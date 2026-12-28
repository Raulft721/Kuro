//! Terminales: shells en ConPTY (con `portable-pty`) conectadas a la interfaz.

pub mod integration;
pub mod shell;
mod batch;
pub mod early;
mod job;
mod own;
mod procs;
mod utf8;

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};

use self::shell::ShellKind;
use self::utf8::Utf8Stream;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    /// Proceso de la shell, para saber si tiene programas en marcha.
    pid: Option<u32>,
}

impl Session {
    /// Cierra la terminal como Windows Terminal: termina la shell y cierra la
    /// pseudoconsola, lo que cierra también los programas de consola que cuelgan de
    /// ella (`ping -t`, `claude`…). Los programas con ventana propia (`code .`) siguen vivos.
    fn close(self) {
        let Session {
            master,
            writer,
            mut killer,
            ..
        } = self;
        let _ = killer.kill();
        drop(writer);
        drop(master); // ClosePseudoConsole: el hilo lector recibe EOF.
    }
}

/// Lo primero que hace ConPTY: preguntar dónde está el cursor y esperar la respuesta.
const CURSOR_QUERY: &str = "\x1b[6n";
/// En una terminal nueva siempre está arriba del todo.
const CURSOR_ANSWER: &str = "\x1b[1;1R";

type Sessions = Arc<Mutex<HashMap<u32, Session>>>;

/// Estado compartido con todas las terminales abiertas.
pub struct PtyManager {
    sessions: Sessions,
    /// `true` al cerrar Kuro. Cada `spawn` lo tiene en lectura mientras dura y `shutdown` lo pide
    /// en escritura: espera a las shells a medio abrir y las cierra también.
    closing: RwLock<bool>,
    next_id: AtomicU32,
    /// `MaximumHistoryCount` que pide la configuración (0: no tocar).
    history_limit: AtomicU32,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(2),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn write_to(sessions: &Sessions, id: u32, data: &str) -> Result<(), String> {
    let mut sessions = sessions.lock().unwrap();
    let s = sessions.get_mut(&id).ok_or("terminal no encontrada")?;
    s.writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    s.writer.flush().map_err(|e| e.to_string())
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            closing: RwLock::new(false),
            next_id: AtomicU32::new(1),
            history_limit: AtomicU32::new(0),
        }
    }

    /// Límite del historial para las shells que se abran a partir de ahora.
    pub fn set_history_limit(&self, limit: u32) {
        self.history_limit.store(limit, Ordering::Relaxed);
    }

    /// Abre la shell `kind` (con la integración de shell) en una PTY nueva, en la
    /// carpeta `cwd` (o la del usuario), y devuelve su id.
    ///
    /// Usa tres hilos que solo despiertan cuando hay algo (sin sondeos):
    /// - el lector recoge la salida y otro la manda agrupada a `on_output` (si devuelve
    ///   `false`, se deja de leer): ver `batch.rs`;
    /// - el vigilante espera a que la shell termine (`exit`), cierra la pseudoconsola
    ///   (ConPTY no da EOF por sí sola al morir la shell) y llama a `on_exit`.
    ///   No llama a `on_exit` (que recibe el id) si la terminal ya se había cerrado desde Kuro.
    ///
    /// A la pregunta inicial de ConPTY (posición del cursor) se contesta aquí, sin que salga por
    /// `on_output`: puede no haber interfaz todavía, y una segunda respuesta sería una tecla suelta.
    pub fn spawn(
        &self,
        kind: ShellKind,
        cwd: Option<String>,
        cols: u16,
        rows: u16,
        previous: Option<&str>,
        on_output: impl FnMut(String) -> bool + Send + 'static,
        on_exit: impl FnOnce(u32) + Send + 'static,
    ) -> Result<u32, String> {
        let closing = self.closing.read().unwrap();
        if *closing {
            return Err("Kuro se está cerrando".into());
        }
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|e| e.to_string())?;

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let exe = kind
            .path()
            .ok_or_else(|| format!("no se encuentra la shell {kind:?}"))?;
        // Lo que tenía la pestaña que se reabre lo escribe la propia shell al arrancar. Por qué:
        // escrito por la interfaz, ConPTY no lo conocería y lo borraría al pintar su pantalla.
        let previous = previous.filter(|t| !t.is_empty()).and_then(|text| {
            let path = std::env::temp_dir().join(format!("kuro-previo-{}-{id}.txt", std::process::id()));
            std::fs::write(&path, integration::previous_bytes(text)).ok().map(|()| path)
        });
        let mut cmd = CommandBuilder::new(exe);
        if let Some(path) = &previous {
            cmd.env(integration::PREVIOUS_VAR, format!("\"{}\"", path.display()));
        }
        if kind.is_powershell() {
            cmd.args(integration::powershell_args());
        } else if kind == ShellKind::Cmd {
            cmd.args(integration::cmd_args(previous.is_some()));
        }
        // Si la carpeta ya no existe (pestaña reabierta), se abre en la del usuario.
        let start_dir = cwd
            .filter(|d| std::path::Path::new(d).is_dir())
            .or_else(|| std::env::var("USERPROFILE").ok());
        if let Some(dir) = start_dir {
            cmd.cwd(dir);
        }
        cmd.env("TERM_PROGRAM", "Kuro");
        let limit = self.history_limit.load(Ordering::Relaxed);
        if limit > 0 {
            cmd.env("KURO_HISTORY_LIMIT", limit.to_string());
        }
        // Identifica la pestaña para `kuro.exe --hook` (lo heredan Claude Code y sus hooks).
        cmd.env("KURO_TAB_ID", id.to_string());
        // Marcas para cmd, también si se abre desde PowerShell (PowerShell no usa PROMPT).
        let user_prompt = std::env::var("PROMPT").ok();
        cmd.env("PROMPT", integration::cmd_prompt(user_prompt.as_deref()));

        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        if let Some(process) = child.as_raw_handle() {
            job::tie(process);
        }
        drop(pair.slave);
        let killer = child.clone_killer();
        let pid = child.process_id();

        let opened = pair
            .master
            .try_clone_reader()
            .and_then(|r| Ok((r, pair.master.take_writer()?)));
        let (mut reader, writer) = match opened {
            Ok(v) => v,
            Err(e) => {
                let _ = child.kill();
                return Err(e.to_string());
            }
        };

        self.sessions.lock().unwrap().insert(
            id,
            Session {
                master: pair.master,
                writer,
                killer,
                pid,
            },
        );

        let batcher =
            batch::start(format!("pty-send-{id}"), on_output).map_err(|e| e.to_string())?;
        let answer_to = Arc::clone(&self.sessions);
        std::thread::Builder::new()
            .name(format!("pty-read-{id}"))
            .spawn(move || {
                let mut buf = [0u8; 16 * 1024];
                let mut text = Utf8Stream::default();
                let mut fase = own::FaseFilter::default();
                let mut answered = false;
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let mut s = fase.push(text.push(&buf[..n]), own::fase_line);
                    if !answered && s.contains(CURSOR_QUERY) {
                        answered = true;
                        s = s.replacen(CURSOR_QUERY, "", 1);
                        let _ = write_to(&answer_to, id, CURSOR_ANSWER);
                    }
                    if !s.is_empty() && !batcher.push(&s) {
                        break;
                    }
                }
            })
            .map_err(|e| e.to_string())?;

        let sessions = Arc::clone(&self.sessions);
        std::thread::Builder::new()
            .name(format!("pty-wait-{id}"))
            .spawn(move || {
                let _ = child.wait();
                // La shell lo borra al leerlo; esto es por si murió antes.
                if let Some(path) = previous {
                    let _ = std::fs::remove_file(path);
                }
                let session = sessions.lock().unwrap().remove(&id);
                if let Some(s) = session {
                    s.close();
                    on_exit(id);
                }
            })
            .map_err(|e| e.to_string())?;

        Ok(id)
    }

    pub fn write(&self, id: u32, data: &str) -> Result<(), String> {
        write_to(&self.sessions, id, data)
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let sessions = self.sessions.lock().unwrap();
        let s = sessions.get(&id).ok_or("terminal no encontrada")?;
        s.master.resize(size(cols, rows)).map_err(|e| e.to_string())
    }

    /// Cierra una terminal desde Kuro (cerrar su pestaña). No avisa con `on_exit`.
    pub fn close(&self, id: u32) {
        let session = self.sessions.lock().unwrap().remove(&id);
        if let Some(s) = session {
            s.close();
        }
    }

    /// ¿Tiene la shell un programa en marcha (un proceso hijo vivo)?
    pub fn has_running_program(&self, id: u32) -> bool {
        let pid = self.sessions.lock().unwrap().get(&id).and_then(|s| s.pid);
        pid.is_some_and(procs::shell_has_children)
    }

    /// Cierra todas las terminales (al cerrar la ventana) y ya no deja abrir más.
    pub fn shutdown(&self) {
        *self.closing.write().unwrap() = true;
        self.close_all();
    }

    /// Cierra todas las terminales, pero se pueden abrir más (la página se ha recargado).
    pub fn close_all(&self) {
        let sessions: Vec<Session> = self
            .sessions
            .lock()
            .unwrap()
            .drain()
            .map(|(_, s)| s)
            .collect();
        for s in sessions {
            s.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn close_all_deja_abrir_mas() {
        let m = PtyManager::new();
        let open = || m.spawn(ShellKind::Cmd, None, 80, 25, None, |_| true, |_| {});
        open().unwrap();
        open().unwrap();
        m.close_all();
        assert!(m.sessions.lock().unwrap().is_empty());
        open().unwrap();
        m.shutdown();
        assert!(open().is_err());
    }
    use std::time::{Duration, Instant};

    /// Las shells de los tests escriben su historial en un archivo temporal, no en el del usuario.
    fn separate_history() {
        let path = std::env::temp_dir().join("kuro-tests-history.txt");
        std::env::set_var("KURO_HISTORY_PATH", path);
    }

    /// Abre una terminal cuya salida y cierre llegan por canales.
    fn open(m: &PtyManager) -> (u32, mpsc::Receiver<String>, mpsc::Receiver<()>) {
        open_kind(m, ShellKind::PowerShell)
    }

    fn open_kind(
        m: &PtyManager,
        kind: ShellKind,
    ) -> (u32, mpsc::Receiver<String>, mpsc::Receiver<()>) {
        let (out_tx, out_rx) = mpsc::channel();
        let (exit_tx, exit_rx) = mpsc::channel();
        separate_history();
        let id = m
            .spawn(
                kind,
                None,
                80,
                24,
                None,
                move |s| out_tx.send(s).is_ok(),
                move |_| {
                    let _ = exit_tx.send(());
                },
            )
            .expect("shell");
        (id, out_rx, exit_rx)
    }

    /// Va leyendo la salida de la shell hasta que `found` devuelve algo (máx. 20 s).
    fn wait_for<T>(
        rx: &mpsc::Receiver<String>,
        out: &mut String,
        found: impl Fn(&str) -> Option<T>,
    ) -> Option<T> {
        if let Some(v) = found(out) {
            return Some(v);
        }
        let limit = Instant::now() + Duration::from_secs(20);
        while Instant::now() < limit {
            if let Ok(s) = rx.recv_timeout(Duration::from_millis(200)) {
                out.push_str(&s);
                if let Some(v) = found(out) {
                    return Some(v);
                }
            }
        }
        None
    }

    /// Busca `pid=<número>.` en la salida (el eco del comando no lleva número).
    fn parse_pid(out: &str) -> Option<u32> {
        out.split("pid=")
            .skip(1)
            .find_map(|s| s.split('.').next()?.trim().parse().ok())
    }

    fn alive(pid: u32) -> bool {
        let out = std::process::Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).contains(&pid.to_string())
    }

    #[test]
    fn powershell_responde_y_al_cerrar_no_quedan_huerfanos() {
        let m = PtyManager::new();
        let (id, rx, exit_rx) = open(&m);
        m.write(id, "Write-Output ('kuro-' + (6*7))\r").unwrap();
        // Un nieto de consola que no termina nunca, como `ping -t`.
        m.write(
            id,
            "$p = Start-Process ping -ArgumentList '-t','127.0.0.1' -NoNewWindow -PassThru; 'pid=' + $p.Id + '.'\r",
        )
        .unwrap();

        let mut out = String::new();
        let ok = wait_for(&rx, &mut out, |o| o.contains("kuro-42").then_some(()));
        assert!(ok.is_some(), "salida: {out:?}");
        let pid = wait_for(&rx, &mut out, parse_pid);
        let pid = pid.unwrap_or_else(|| panic!("sin pid del ping; salida: {out:?}"));
        assert!(alive(pid), "el ping debería estar vivo");

        m.shutdown();
        let limit = Instant::now() + Duration::from_secs(5);
        while alive(pid) {
            assert!(
                Instant::now() < limit,
                "el ping sigue vivo tras cerrar la terminal"
            );
            std::thread::sleep(Duration::from_millis(100));
        }
        // Cerrada desde Kuro: no se avisa como si la shell hubiera hecho `exit`.
        assert!(exit_rx.recv_timeout(Duration::from_secs(1)).is_err());
    }

    /// Las shells se abren en otro hilo: al cerrar Kuro puede haber alguna a medias.
    #[test]
    fn cerrar_kuro_con_shells_a_medio_abrir_no_deja_ninguna() {
        separate_history();
        let m = PtyManager::new();
        std::thread::scope(|s| {
            for i in 0..8 {
                let m = &m;
                s.spawn(move || {
                    // Escalonadas, para que el cierre pille a unas antes y a otras después.
                    std::thread::sleep(Duration::from_millis(10 * i));
                    let _ = m.spawn(ShellKind::Cmd, None, 80, 24, None, |_| true, |_| {});
                });
            }
            std::thread::sleep(Duration::from_millis(40));
            m.shutdown();
        });
        let left = m.sessions.lock().unwrap().len();
        // Si falla, que el propio test no deje shells vivas.
        for (_, s) in m.sessions.lock().unwrap().drain() {
            s.close();
        }
        assert_eq!(left, 0, "shells abiertas después de cerrar Kuro");
    }

    /// Marcas `ESC ] 133;D;<código> BEL` de la salida, en orden.
    fn exit_codes(out: &str) -> Vec<String> {
        out.split("\x1b]133;D;")
            .skip(1)
            .filter_map(|s| s.split('\x07').next().map(String::from))
            .collect()
    }

    #[test]
    fn integracion_de_shell_en_powershell_y_cmd() {
        let m = PtyManager::new();
        let (id, rx, _exit) = open(&m);
        let mut out = String::new();
        let ready = wait_for(&rx, &mut out, |o| o.contains("\x1b]133;B\x07").then_some(()));
        assert!(ready.is_some(), "sin marca B; salida: {out:?}");
        assert!(out.contains("\x1b]133;A\x07"), "sin marca A");
        assert!(out.contains("\x1b]7;file://"), "sin OSC 7");

        // Comando que va bien, cmdlet que falla y programa con código propio.
        m.write(id, "Write-Output ok\r").unwrap();
        m.write(id, "Get-Item C:\\no-existe-kuro\r").unwrap();
        m.write(id, "cmd /c exit 3\r").unwrap();
        m.write(id, "'tab=' + $env:KURO_TAB_ID + '.'\r").unwrap();
        let codes = wait_for(&rx, &mut out, |o| {
            let c = exit_codes(o);
            (c.len() >= 4).then_some(c)
        });
        let codes = codes.unwrap_or_else(|| panic!("códigos: {:?}; salida: {out:?}", exit_codes(&out)));
        assert_eq!(codes[..4], ["0", "1", "3", "0"]);
        let tab = wait_for(&rx, &mut out, |o| o.contains(&format!("tab={id}.")).then_some(()));
        assert!(tab.is_some(), "sin KURO_TAB_ID; salida: {out:?}");

        // cmd abierto desde PowerShell hereda PROMPT y manda sus marcas (terminadas en ESC \\).
        m.write(id, "cmd\r").unwrap();
        let cmd = wait_for(&rx, &mut out, |o| o.contains("\x1b]133;B\x1b\\").then_some(()));
        assert!(cmd.is_some(), "cmd sin marcas; salida: {out:?}");
        m.shutdown();
    }

    #[test]
    fn exit_avisa_y_cierra_la_terminal() {
        let m = PtyManager::new();
        let (id, _rx, exit_rx) = open(&m);
        m.write(id, "exit\r").unwrap();
        assert!(
            exit_rx.recv_timeout(Duration::from_secs(10)).is_ok(),
            "no llegó el aviso de que la shell terminó"
        );
        assert!(
            m.write(id, "dir\r").is_err(),
            "la terminal sigue registrada"
        );
    }

    #[test]
    fn cerrar_una_pestana_no_avisa_y_deja_las_otras() {
        let m = PtyManager::new();
        let (a, _rx_a, exit_a) = open(&m);
        let (b, rx_b, _exit_b) = open(&m);
        assert_ne!(a, b);
        m.close(a);
        assert!(m.write(a, "dir\r").is_err(), "la cerrada sigue registrada");
        assert!(exit_a.recv_timeout(Duration::from_secs(1)).is_err());
        // La otra sigue viva y responde.
        m.write(b, "Write-Output ('kuro-' + (6*7))\r").unwrap();
        let mut out = String::new();
        let ok = wait_for(&rx_b, &mut out, |o| o.contains("kuro-42").then_some(()));
        assert!(ok.is_some(), "salida: {out:?}");
        m.shutdown();
    }

    #[test]
    fn detecta_si_hay_un_programa_en_marcha() {
        let m = PtyManager::new();
        let (id, rx, _exit) = open(&m);
        let mut out = String::new();
        let ready = wait_for(&rx, &mut out, |o| o.contains("\x1b]133;B\x07").then_some(()));
        assert!(ready.is_some(), "sin prompt; salida: {out:?}");
        assert!(!m.has_running_program(id), "en reposo no hay programa");

        m.write(id, "ping -n 6 127.0.0.1\r").unwrap();
        let limit = Instant::now() + Duration::from_secs(10);
        while !m.has_running_program(id) {
            assert!(Instant::now() < limit, "no se vio el ping como hijo");
            std::thread::sleep(Duration::from_millis(100));
        }
        // Al terminar el programa, la shell vuelve al prompt y ya no hay hijos.
        let limit = Instant::now() + Duration::from_secs(15);
        while m.has_running_program(id) {
            assert!(Instant::now() < limit, "el ping no terminó");
            std::thread::sleep(Duration::from_millis(100));
        }
        m.shutdown();
    }

    #[test]
    fn cmd_abre_en_su_carpeta_y_con_su_id() {
        let m = PtyManager::new();
        let (out_tx, rx) = mpsc::channel();
        let dir = std::env::temp_dir();
        separate_history();
        let id = m
            .spawn(
                ShellKind::Cmd,
                Some(dir.to_string_lossy().into_owned()),
                80,
                24,
                None,
                move |s| out_tx.send(s).is_ok(),
                |_| {},
            )
            .expect("cmd");
        m.write(id, "echo tab=%KURO_TAB_ID%.\r").unwrap();
        let mut out = String::new();
        let ok = wait_for(&rx, &mut out, |o| o.contains(&format!("tab={id}.")).then_some(()));
        assert!(ok.is_some(), "sin KURO_TAB_ID en cmd; salida: {out:?}");
        // El prompt de cmd lleva la carpeta (OSC 7) con la de arranque.
        let name = dir.file_name().unwrap().to_string_lossy().to_lowercase();
        assert!(out.to_lowercase().contains(&name), "salida: {out:?}");
        m.shutdown();
    }

    #[test]
    fn comandos_propios_ver_y_fase_en_cmd() {
        let m = PtyManager::new();
        let (out_tx, rx) = mpsc::channel();
        let dir = std::env::temp_dir();
        separate_history();
        let id = m
            .spawn(
                ShellKind::Cmd,
                Some(dir.to_string_lossy().into_owned()),
                80,
                24,
                None,
                move |s| out_tx.send(s).is_ok(),
                |_| {},
            )
            .expect("cmd");
        m.write(id, "ver sub\\a b.md\r").unwrap();
        m.write(id, "fase\r").unwrap();
        m.write(id, "probar\r").unwrap();
        let mut out = String::new();
        let ok = wait_for(&rx, &mut out, |o| {
            (o.contains("No hay fases en esta carpeta") && o.contains("\x1b]7777;ver;") && o.contains("\x1b]7777;probar;")).then_some(())
        });
        assert!(ok.is_some(), "salida: {out:?}");
        let ver = out.split("\x1b]7777;ver;").nth(1).unwrap();
        let ver = ver.split('\x07').next().unwrap();
        let (cwd, args) = ver.split_once(';').unwrap();
        assert_eq!(args, "sub\\a b.md", "{ver:?}");
        assert!(cwd.to_lowercase().starts_with(&dir.to_string_lossy().to_lowercase().trim_end_matches('\\').to_string()), "{cwd:?}");
        assert!(!out.contains("\x1b]7777;fase;"), "la secuencia de fase debería sustituirse");
        let probar = out.split("\x1b]7777;probar;").nth(1).unwrap().split('\x07').next().unwrap();
        assert!(probar.contains(';'), "probar manda carpeta y argumentos: {probar:?}");
        m.shutdown();
    }

    #[test]
    fn comandos_propios_ver_y_fase_en_powershell() {
        let dir = std::env::temp_dir().join(format!("kuro-ver-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("docs")).unwrap();
        std::fs::write(dir.join("docs").join("x.md"), "# x\n").unwrap();
        let m = PtyManager::new();
        let (id, rx, _exit) = open(&m);
        let mut out = String::new();
        let ready = wait_for(&rx, &mut out, |o| o.contains("\x1b]133;B\x07").then_some(()));
        assert!(ready.is_some(), "sin marca B; salida: {out:?}");
        m.write(id, &format!("cd '{}'\r", dir.display())).unwrap();
        m.write(id, "ver 'no existe.md'\r").unwrap();
        m.write(id, "ver docs/x.md\r").unwrap();
        m.write(id, "fase\r").unwrap();
        let ok = wait_for(&rx, &mut out, |o| {
            (o.contains("\x1b]7777;ver;") && o.contains("No hay fases en esta carpeta")).then_some(())
        });
        assert!(ok.is_some(), "salida: {out:?}");
        // El que no existe falla (bloque en rojo) y no manda la secuencia.
        assert!(out.contains("No existe no existe.md en esta carpeta"), "{out:?}");
        assert_eq!(out.matches("\x1b]7777;ver;").count(), 1, "{out:?}");
        let codes = exit_codes(&out);
        assert_eq!(codes.get(1).map(String::as_str), Some("1"), "códigos: {codes:?}");
        assert!(out.contains(";docs/x.md\x07"), "{out:?}");
        assert!(!out.contains("\x1b]7777;fase;"), "la secuencia de fase debería sustituirse");
        m.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Reabrir una pestaña: la shell enseña lo que tenía antes, con sus colores y acentos,
    /// y borra el archivo temporal.
    #[test]
    fn la_shell_ensena_el_texto_previo() {
        let m = PtyManager::new();
        for kind in [ShellKind::PowerShell, ShellKind::Cmd] {
            separate_history();
            let (tx, rx) = mpsc::channel();
            let text = "\u{1b}[31mañadió\u{1b}[0m ╭─ «eñe»\r\nsegunda línea\r\n";
            let id = m
                .spawn(kind, None, 80, 24, Some(text), move |s| tx.send(s).is_ok(), |_| {})
                .unwrap();
            let mut all = String::new();
            let end = Instant::now() + Duration::from_secs(20);
            while Instant::now() < end && !all.contains("]133;B") {
                if let Ok(s) = rx.recv_timeout(Duration::from_millis(200)) {
                    all.push_str(&s);
                }
            }
            m.close(id);
            assert!(all.contains("añadió") && all.contains("╭─ «eñe»"), "{kind:?}: {all:?}");
            assert!(all.contains("\u{1b}[31m"), "{kind:?} sin color: {all:?}");
            assert!(all.find("segunda línea") < all.find("]133;A"), "{kind:?}: {all:?}");
            let left = std::env::temp_dir().join(format!("kuro-previo-{}-{id}.txt", std::process::id()));
            assert!(!left.exists(), "{kind:?} dejó el archivo temporal");
        }
    }
}
