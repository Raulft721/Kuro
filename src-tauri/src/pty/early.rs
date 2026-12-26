//! Shells que se lanzan nada más abrir Kuro, a la vez que la ventana: cuando la interfaz está
//! lista, PowerShell ya lleva un rato arrancando y el primer prompt sale antes.
//!
//! La salida de cada una se guarda hasta que la interfaz la recoge (`claim`). Las que nadie
//! recoge se cierran (`discard`).

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;

use super::shell::ShellKind;
use super::PtyManager;
use crate::config::{Config, Session};

/// Tamaño con el que se lanzan si la sesión no dice otro: el de la ventana por defecto.
pub const DEFAULT_SIZE: (u16, u16) = (119, 35);
/// Con tanto guardado sin recoger, la shell espera en vez de acumular más.
const MAX_WAITING: usize = 1024 * 1024;

type Output = Box<dyn FnMut(String) -> bool + Send>;
type Exit = Box<dyn FnOnce(u32) + Send>;

#[derive(Default)]
struct State {
    waiting: String,
    send: Option<Output>,
    on_exit: Option<Exit>,
    /// La shell terminó.
    exited: bool,
    /// Nadie la va a recoger.
    dropped: bool,
}

/// Salida de una shell: se guarda hasta que hay a quién dársela.
#[derive(Default)]
struct Outlet {
    state: Mutex<State>,
    changed: Condvar,
}

impl Outlet {
    fn push(&self, text: String) -> bool {
        let mut state = self.state.lock().unwrap();
        while state.send.is_none() && !state.dropped && state.waiting.len() >= MAX_WAITING {
            state = self.changed.wait(state).unwrap();
        }
        if state.dropped {
            return false;
        }
        match &mut state.send {
            Some(send) => send(text),
            None => {
                state.waiting.push_str(&text);
                true
            }
        }
    }

    /// Entrega lo guardado y, desde ahora, lo que llegue. `false` si la shell ya terminó.
    fn attach(&self, mut send: Output, on_exit: Exit) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.exited {
            return false;
        }
        let waiting = std::mem::take(&mut state.waiting);
        if !waiting.is_empty() {
            send(waiting);
        }
        state.send = Some(send);
        state.on_exit = Some(on_exit);
        self.changed.notify_all();
        true
    }

    fn exit(&self, id: u32) {
        let on_exit = {
            let mut state = self.state.lock().unwrap();
            state.exited = true;
            state.on_exit.take()
        };
        if let Some(f) = on_exit {
            f(id);
        }
    }

    fn discard(&self) {
        self.state.lock().unwrap().dropped = true;
        self.changed.notify_all();
    }
}

/// Una terminal que hay que tener lista.
#[derive(Clone, Debug, PartialEq)]
pub struct Wanted {
    /// Posición de su pestaña en la sesión.
    pub slot: usize,
    pub shell: ShellKind,
    pub cwd: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

/// Las terminales de la sesión o, si no hay ninguna pestaña, la de por defecto. Elige la shell
/// igual que la interfaz: si no está instalada, la de la configuración y, si no, PowerShell.
pub fn plan(session: &Session, config: &Config, installed: impl Fn(ShellKind) -> bool) -> Vec<Wanted> {
    let default = if installed(config.shell) { config.shell } else { ShellKind::PowerShell };
    let (cols, rows) = session.size.map_or(DEFAULT_SIZE, |s| (s.cols, s.rows));
    if session.tabs.is_empty() {
        return vec![Wanted { slot: 0, shell: default, cwd: None, cols, rows }];
    }
    let terminals = session.tabs.iter().enumerate().filter(|(_, t)| t.file.is_none());
    terminals
        .map(|(slot, t)| Wanted {
            slot,
            shell: if installed(t.shell) { t.shell } else { default },
            cwd: t.cwd.clone(),
            cols,
            rows,
        })
        .collect()
}

struct Early {
    wanted: Wanted,
    outlet: Arc<Outlet>,
    /// Termina al estar creada la shell y da su id.
    opening: JoinHandle<Result<u32, String>>,
}

/// Shell recogida: su id y el tamaño con el que está pintando.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct Opened {
    pub id: u32,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Default)]
pub struct EarlyShells(Mutex<HashMap<usize, Early>>);

impl EarlyShells {
    /// Lanza esas shells, cada una en su hilo. No espera a que estén.
    pub fn launch(&self, manager: &Arc<PtyManager>, wanted: Vec<Wanted>) {
        let mut shells = self.0.lock().unwrap();
        for w in wanted {
            let outlet = Arc::new(Outlet::default());
            let (m, o, spec) = (Arc::clone(manager), Arc::clone(&outlet), w.clone());
            let opening = std::thread::Builder::new().name(format!("pty-early-{}", w.slot)).spawn(move || {
                let exit = Arc::clone(&o);
                m.spawn(spec.shell, spec.cwd, spec.cols, spec.rows, None, move |s| o.push(s), move |id| exit.exit(id))
            });
            if let Ok(opening) = opening {
                shells.insert(w.slot, Early { wanted: w, outlet, opening });
            }
        }
    }

    /// Recoge la shell de la pestaña `slot`: lo que ya haya escrito y lo que escriba después va a
    /// `send`. `None` si no la hay, no es la que se pide, falló o ya terminó: hay que abrir otra.
    pub fn claim(
        &self,
        manager: &PtyManager,
        slot: usize,
        shell: ShellKind,
        cwd: Option<&str>,
        send: impl FnMut(String) -> bool + Send + 'static,
        on_exit: impl FnOnce(u32) + Send + 'static,
    ) -> Option<Opened> {
        let early = self.0.lock().unwrap().remove(&slot)?;
        if early.wanted.shell != shell || early.wanted.cwd.as_deref() != cwd {
            early.close(manager);
            return None;
        }
        let Early { wanted, outlet, opening } = early;
        let id = opening.join().ok()?.ok()?;
        outlet
            .attach(Box::new(send), Box::new(on_exit))
            .then_some(Opened { id, cols: wanted.cols, rows: wanted.rows })
    }

    /// Cierra las que nadie ha recogido.
    pub fn discard(&self, manager: &PtyManager) {
        let left: Vec<Early> = self.0.lock().unwrap().drain().map(|(_, e)| e).collect();
        for early in left {
            early.close(manager);
        }
    }
}

impl Early {
    fn close(self, manager: &PtyManager) {
        self.outlet.discard();
        if let Ok(Ok(id)) = self.opening.join() {
            manager.close(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    fn wanted(shell: ShellKind) -> Wanted {
        Wanted { slot: 0, shell, cwd: None, cols: 90, rows: 20 }
    }

    fn setup(shell: ShellKind) -> (Arc<PtyManager>, EarlyShells) {
        std::env::set_var("KURO_HISTORY_PATH", std::env::temp_dir().join("kuro-tests-history.txt"));
        let m = Arc::new(PtyManager::new());
        let early = EarlyShells::default();
        early.launch(&m, vec![wanted(shell)]);
        (m, early)
    }

    fn until(what: &str, f: impl Fn() -> bool) {
        let limit = Instant::now() + Duration::from_secs(20);
        while !f() {
            assert!(Instant::now() < limit, "{what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn waiting(early: &EarlyShells) -> String {
        early.0.lock().unwrap()[&0].outlet.state.lock().unwrap().waiting.clone()
    }

    #[test]
    fn se_lanzan_las_terminales_de_la_sesion_o_la_de_por_defecto() {
        let session = |json: &str| serde_json::from_str::<Session>(json).unwrap();
        let config = Config { shell: ShellKind::Cmd, ..Config::default() };
        let no_pwsh = |k| k != ShellKind::Pwsh;
        let (cols, rows) = DEFAULT_SIZE;
        let one = |slot, shell, cwd: Option<&str>, cols, rows| Wanted { slot, shell, cwd: cwd.map(Into::into), cols, rows };
        assert_eq!(plan(&Session::default(), &config, no_pwsh), [one(0, ShellKind::Cmd, None, cols, rows)]);
        let s = session(
            r#"{"tabs":[{"shell":"pwsh","cwd":"C:\\a"},{"shell":"cmd","cwd":null,"file":"x.md"},{"shell":"powershell","cwd":null}],
                "size":{"cols":90,"rows":20}}"#,
        );
        assert_eq!(
            plan(&s, &config, no_pwsh),
            [one(0, ShellKind::Cmd, Some("C:\\a"), 90, 20), one(2, ShellKind::PowerShell, None, 90, 20)]
        );
        // De una versión anterior (sin tamaño) o solo con archivos.
        assert_eq!(plan(&session(r#"{"tabs":[{"shell":"cmd","cwd":null}]}"#), &config, no_pwsh)[0].cols, cols);
        assert!(plan(&session(r#"{"tabs":[{"shell":"cmd","cwd":null,"file":"x.md"}]}"#), &config, no_pwsh).is_empty());
        let config = Config { shell: ShellKind::Pwsh, ..Config::default() };
        assert_eq!(plan(&Session::default(), &config, no_pwsh)[0].shell, ShellKind::PowerShell);
    }

    #[test]
    fn la_salida_guardada_llega_entera_y_en_orden() {
        let o = Arc::new(Outlet::default());
        let writer = Arc::clone(&o);
        let t = std::thread::spawn(move || (0..5000).for_each(|i| assert!(writer.push(format!("{i},")))));
        std::thread::sleep(Duration::from_millis(1)); // que la entrega caiga a medias
        let (tx, rx) = mpsc::channel();
        assert!(o.attach(Box::new(move |s| tx.send(s).is_ok()), Box::new(|_| {})));
        t.join().unwrap();
        o.state.lock().unwrap().send = None;
        let expected: String = (0..5000).map(|i| format!("{i},")).collect();
        assert_eq!(rx.iter().collect::<String>(), expected);
    }

    #[test]
    fn con_demasiado_sin_recoger_la_shell_espera() {
        let o = Arc::new(Outlet::default());
        assert!(o.push("x".repeat(MAX_WAITING)));
        let writer = Arc::clone(&o);
        let t = std::thread::spawn(move || writer.push("y".into()));
        std::thread::sleep(Duration::from_millis(100));
        assert!(!t.is_finished(), "debería estar esperando");
        o.discard();
        assert!(!t.join().unwrap());
    }

    #[test]
    fn el_primer_prompt_sale_sin_interfaz_y_se_recoge_con_su_tamano() {
        let (m, early) = setup(ShellKind::PowerShell);
        // Sin nadie que conteste a ConPTY, el prompt solo sale si contesta Rust.
        until("sin prompt", || waiting(&early).contains("\x1b]133;B\x07"));
        assert!(!waiting(&early).contains("\x1b[6n"), "xterm contestaría otra vez");
        let (tx, rx) = mpsc::channel();
        let got = early.claim(&m, 0, ShellKind::PowerShell, None, move |s| tx.send(s).is_ok(), |_| {}).unwrap();
        assert_eq!((got.cols, got.rows), (90, 20));
        m.write(got.id, "'tab=' + $env:KURO_TAB_ID + '.' + $Host.UI.RawUI.WindowSize.Width + '.'\r").unwrap();
        let mut out = String::new();
        let limit = Instant::now() + Duration::from_secs(20);
        while !out.contains(&format!("tab={}.90.", got.id)) {
            assert!(Instant::now() < limit, "salida: {out:?}");
            out.push_str(&rx.recv_timeout(Duration::from_millis(200)).unwrap_or_default());
        }
        // Uno antes del comando; el siguiente todavía puede estar por llegar.
        let before = out.split("\x1b]133;C").next().unwrap();
        assert_eq!(before.matches("\x1b]133;B\x07").count(), 1, "prompt repetido o perdido: {out:?}");
        m.shutdown();
    }

    #[test]
    fn si_termino_antes_de_recogerla_no_se_da() {
        let (m, early) = setup(ShellKind::Cmd);
        until("sin prompt", || waiting(&early).contains("133;B"));
        let id = *m.sessions.lock().unwrap().keys().next().unwrap();
        m.write(id, "exit\r").unwrap();
        until("no terminó", || early.0.lock().unwrap()[&0].outlet.state.lock().unwrap().exited);
        assert_eq!(early.claim(&m, 0, ShellKind::Cmd, None, |_| true, |_| panic!("no se había recogido")), None);
    }

    #[test]
    fn la_que_nadie_recoge_o_no_es_la_que_se_pide_se_cierra() {
        let (m, early) = setup(ShellKind::Cmd);
        early.discard(&m); // recién lanzada: a medio abrir
        assert!(m.sessions.lock().unwrap().is_empty());
        assert_eq!(early.claim(&m, 0, ShellKind::Cmd, None, |_| true, |_| {}), None);

        early.launch(&m, vec![wanted(ShellKind::Cmd)]);
        assert_eq!(early.claim(&m, 0, ShellKind::Cmd, Some("C:\\"), |_| true, |_| {}), None);
        assert!(m.sessions.lock().unwrap().is_empty());
    }

    #[test]
    fn al_cerrar_kuro_a_medio_abrir_no_queda_ninguna() {
        for ms in [0, 5, 20, 60] {
            let (m, early) = setup(ShellKind::Cmd);
            std::thread::sleep(Duration::from_millis(ms));
            m.shutdown();
            early.discard(&m); // espera a los hilos
            assert!(m.sessions.lock().unwrap().is_empty(), "a los {ms} ms");
        }
    }
}
