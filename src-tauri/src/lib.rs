pub mod claude;
mod complete;
mod config;
mod dirwatch;
mod filewatch;
mod files;
mod git;
mod history;
mod install;
mod launch;
mod links;
pub mod hook;
mod notify;
mod pdfkeys;
mod phase;
mod pty;
mod winstate;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use hook::Message;
use pty::early::{EarlyShells, Opened};
use pty::shell::ShellKind;
use pty::PtyManager;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};

/// Cambios de git y fase de una carpeta, para las cajitas del prompt.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PromptInfo {
    changes: Option<git::Changes>,
    phase: Option<phase::Phase>,
    /// Comando de arrancar del `CLAUDE.md` (para ▶ Probar).
    launch: Option<String>,
    /// ¿Hay `PROGRESS.md` en la carpeta? (para ver PROGRESS)
    has_progress: bool,
}

/// Calcula lo que enseñan las cajitas. Corre fuera del hilo principal: llama a `git`.
#[tauri::command]
async fn prompt_info(cwd: String, with_phase: bool) -> Result<PromptInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = std::path::Path::new(&cwd);
        PromptInfo {
            changes: git::changes(dir),
            phase: if with_phase { phase::read(dir) } else { None },
            launch: launch::read(dir),
            has_progress: dir.join("PROGRESS.md").is_file(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Archivos cambiados respecto al último commit, para el panel de cambios.
#[tauri::command]
async fn changes_list(cwd: String) -> Option<git::ChangeList> {
    tauri::async_runtime::spawn_blocking(move || git::list(std::path::Path::new(&cwd)))
        .await
        .ok()
        .flatten()
}

/// Diferencias de uno de esos archivos.
#[tauri::command]
async fn changes_diff(root: String, file: git::ChangedFile) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git::diff(std::path::Path::new(&root), &file))
        .await
        .map_err(|e| e.to_string())?
}

/// Comando de arrancar del `CLAUDE.md` de la carpeta (`None`: no hay), para ▶ Probar.
#[tauri::command]
async fn launch_command(cwd: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || launch::read(std::path::Path::new(&cwd)))
        .await
        .ok()
        .flatten()
}

/// Lo añadido al historial de PSReadLine desde `offset`, para las sugerencias en gris.
#[tauri::command]
async fn history_read(path: String, offset: u64) -> Result<history::Chunk, String> {
    tauri::async_runtime::spawn_blocking(move || history::read(std::path::Path::new(&path), offset))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Primera carpeta o archivo de `dir` que empieza por `prefix`, para sugerir rutas.
#[tauri::command]
async fn path_complete(dir: String, prefix: String, dirs_only: bool) -> Option<complete::Match> {
    tauri::async_runtime::spawn_blocking(move || complete::first_match(&dir, &prefix, dirs_only))
        .await
        .ok()
        .flatten()
}

/// Vigila la carpeta de la pestaña activa (`None`: no vigilar). Avisa con `kuro-dir-changed`.
#[tauri::command]
fn dir_watch(app: AppHandle, state: State<'_, dirwatch::DirWatcher>, cwd: Option<String>) {
    let path = cwd.map(std::path::PathBuf::from);
    state.set(path.as_deref(), move || {
        let _ = app.emit("kuro-dir-changed", ());
    });
}

/// Lee un archivo de texto para `ver`: contenido con `\n`, finales de línea y BOM originales.
#[tauri::command]
async fn file_read(path: String) -> Result<files::FileText, String> {
    tauri::async_runtime::spawn_blocking(move || files::read(std::path::Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

/// Guarda el texto del editor devolviéndole al archivo sus finales de línea y su BOM. Con
/// `expected` (la marca de la última lectura o guardado), si alguien lo cambió entretanto no
/// escribe nada y da el error `changed`. Devuelve la marca nueva.
#[tauri::command]
async fn file_write(
    path: String,
    text: String,
    eol: files::Eol,
    bom: bool,
    expected: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        files::write(std::path::Path::new(&path), &text, eol, bom, expected.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Empieza a vigilar un archivo abierto en una pestaña de `ver`. Avisa con
/// `kuro-file-changed` (la ruta como carga) cuando cambia, se borra o se crea de nuevo.
#[tauri::command]
fn file_watch(app: AppHandle, state: State<'_, filewatch::FileWatcher>, path: String) {
    let p = std::path::PathBuf::from(&path);
    state.watch(&p, move || {
        let _ = app.emit("kuro-file-changed", path.clone());
    });
}

/// Deja de vigilar el archivo (al cerrar su pestaña).
#[tauri::command]
fn file_unwatch(state: State<'_, filewatch::FileWatcher>, path: String) {
    state.unwatch(std::path::Path::new(&path));
}

/// Bytes de un archivo (imágenes y PDF) sin pasar por JSON.
#[tauri::command]
async fn file_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || files::read_bytes(std::path::Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}

/// Qué es una ruta: `file`, `dir` o `none` (no existe). Resuelve `ver` sin leer el archivo.
#[tauri::command]
fn path_kind(path: String) -> &'static str {
    let p = std::path::Path::new(&path);
    if p.is_file() {
        "file"
    } else if p.is_dir() {
        "dir"
    } else {
        "none"
    }
}

/// Cuáles de esas rutas son archivos, para subrayarlas en la terminal.
#[tauri::command]
async fn files_exist(paths: Vec<String>) -> Vec<bool> {
    tauri::async_runtime::spawn_blocking(move || links::files_exist(&paths))
        .await
        .unwrap_or_default()
}

/// Abre una URL web en el navegador por defecto.
#[tauri::command]
async fn open_url(url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || links::open_url(&url))
        .await
        .map_err(|e| e.to_string())?
}

/// Momento en que arrancó el proceso, para medir el arranque.
struct StartTime(Instant);

/// La salida corta va como texto; la larga, como bytes (sin pasar por JSON).
fn pty_message(text: String) -> InvokeResponseBody {
    if text.len() < 1024 {
        InvokeResponseBody::Json(serde_json::Value::String(text).to_string())
    } else {
        InvokeResponseBody::Raw(text.into_bytes())
    }
}

/// Abre una shell. Corre fuera del hilo principal: crear el proceso tarda y, con varias pestañas
/// en la sesión, irían de una en una y las demás llamadas esperarían.
/// `slot` es la posición en la sesión que se recupera: si su shell ya se lanzó al empezar, se da esa.
#[tauri::command]
async fn pty_spawn(
    app: AppHandle,
    shell: ShellKind,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    previous: Option<String>,
    slot: Option<usize>,
    output: Channel<InvokeResponseBody>,
) -> Result<Opened, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Arc<PtyManager>>();
        // Si la shell termina sola (`exit`), la interfaz cierra esa pestaña.
        let exit_app = app.clone();
        let on_exit = move |id| {
            let _ = exit_app.emit("pty-exit", id);
        };
        let ready = slot.and_then(|slot| {
            let (output, on_exit) = (output.clone(), on_exit.clone());
            let send = move |s| output.send(pty_message(s)).is_ok();
            app.state::<EarlyShells>().claim(&state, slot, shell, cwd.as_deref(), send, on_exit)
        });
        if let Some(opened) = ready {
            return Ok(opened);
        }
        // Límite del historial de PSReadLine (se lee cada vez: el archivo se puede editar).
        if let Some(dir) = config::data_dir() {
            state.set_history_limit(config::load_config(&dir.join("config.json")).config.history_limit);
        }
        let id = state.spawn(
            shell,
            cwd,
            cols,
            rows,
            previous.as_deref(),
            move |s| output.send(pty_message(s)).is_ok(),
            on_exit,
        )?;
        Ok(Opened { id, cols, rows })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Cierra la terminal de una pestaña.
#[tauri::command]
fn pty_close(state: State<'_, Arc<PtyManager>>, id: u32) {
    state.close(id);
}

/// ¿Tiene esa terminal un programa en marcha (un proceso hijo de la shell)?
#[tauri::command]
fn pty_busy(state: State<'_, Arc<PtyManager>>, id: u32) -> bool {
    state.has_running_program(id)
}

/// Shells que se pueden abrir en este equipo (PowerShell 7 solo si está instalado).
#[tauri::command]
fn shells_available() -> Vec<ShellKind> {
    pty::shell::available()
}

/// Configuración actual y, si hubo un problema al leerla, un aviso (se muestra una vez).
#[tauri::command]
fn config_get() -> serde_json::Value {
    let loaded = match config::data_dir() {
        Some(d) => config::load_config(&d.join("config.json")),
        None => config::Loaded { config: config::Config::default(), warning: None },
    };
    serde_json::json!({ "config": loaded.config, "warning": loaded.warning })
}

/// Guarda el tamaño de fuente (zoom) en `config.json`, sin tocar lo demás.
#[tauri::command]
fn config_set_font_size(size: f64) -> Result<(), String> {
    let dir = config::data_dir().ok_or("sin carpeta de datos")?;
    config::set_font_size(&dir.join("config.json"), size.clamp(6.0, 72.0))
}

/// Guarda si las líneas largas se parten en `ver` (`Alt+Z`), sin tocar lo demás.
#[tauri::command]
fn config_set_word_wrap(on: bool) -> Result<(), String> {
    let dir = config::data_dir().ok_or("sin carpeta de datos")?;
    config::set_word_wrap(&dir.join("config.json"), on)
}

#[tauri::command]
fn session_get() -> config::Session {
    config::data_dir()
        .map(|d| config::load_session(&d.join("session.json")))
        .unwrap_or_default()
}

#[tauri::command]
fn session_save(app: AppHandle, session: config::Session) -> Result<(), String> {
    let dir = config::data_dir().ok_or("sin carpeta de datos")?;
    save_window(&app);
    config::save_session(&dir.join("session.json"), &session)
}

/// Cierra la app (última pestaña cerrada o cierre de ventana confirmado).
#[tauri::command]
fn app_exit(app: AppHandle) {
    save_window(&app);
    app.exit(0);
}

#[tauri::command]
fn pty_write(state: State<'_, Arc<PtyManager>>, id: u32, data: String) -> Result<(), String> {
    state.write(id, &data)
}

#[tauri::command]
fn pty_resize(state: State<'_, Arc<PtyManager>>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    state.resize(id, cols, rows)
}

/// La interfaz avisa de que ya se puede escribir. Si existe `KURO_READY_FILE`
/// (lo pone el script de medir), se escriben ahí los milisegundos desde el arranque.
#[tauri::command]
fn app_ready(start: State<'_, StartTime>, early: State<'_, EarlyShells>, ptys: State<'_, Arc<PtyManager>>) {
    early.discard(&ptys);
    if let Ok(path) = std::env::var("KURO_READY_FILE") {
        let ms = start.0.elapsed().as_millis();
        let _ = std::fs::write(path, ms.to_string());
    }
}

/// Apunta dónde está la ventana, para abrirla ahí la próxima vez.
fn save_window(app: &AppHandle) {
    let state = app.get_webview_window("main").and_then(|w| winstate::current(&w));
    if let (Some(state), Some(dir)) = (state, config::data_dir()) {
        winstate::save(&dir.join("window.json"), &state);
    }
}

/// Trae la ventana principal delante (desde una notificación o una segunda ejecución).
fn bring_to_front(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Mensajes que llegan por la tubería.
fn on_pipe_message(app: &AppHandle, msg: Message) {
    match msg {
        Message::Activate => bring_to_front(app),
        Message::Hook { .. } => {
            let _ = app.emit("kuro-hook", msg);
        }
    }
}

/// Enseña una notificación de Windows. Al pulsarla, Kuro se pone delante y la interfaz
/// recibe `kuro-notification-click` con el `id` (la pestaña).
#[tauri::command]
fn notify_show(app: AppHandle, id: String, title: String, body: String) {
    // En un hilo aparte: no bloquea la interfaz y WinRT lo prefiere.
    std::thread::spawn(move || {
        let clicked = app.clone();
        let res = notify::show(&id, &title, &body, move |launch| {
            bring_to_front(&clicked);
            let _ = clicked.emit("kuro-notification-click", launch);
        });
        if let Err(e) = res {
            eprintln!("notificación: {e}");
        }
    });
}

/// Ruta de `config.json`, para abrirlo desde la paleta.
#[tauri::command]
fn config_path() -> Result<String, String> {
    let dir = config::data_dir().ok_or("sin carpeta de datos")?;
    Ok(dir.join("config.json").to_string_lossy().into_owned())
}

/// Hook de Claude Code: estado y, si la interfaz ya lo había preguntado, si se rechazó.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct HookStatus {
    #[serde(flatten)]
    status: claude::Status,
    declined: bool,
    /// Se rechazó ampliar un hook antiguo (el que hay sigue valiendo).
    update_declined: bool,
    /// Puede poner al día las rutas del hook por su cuenta.
    auto_update: bool,
    /// Error al leer `settings.json` (JSON roto, etc.).
    error: Option<String>,
}

/// Marca de haber rechazado instalar el hook o, con `update`, ampliar uno antiguo.
fn declined_file(update: bool) -> Option<std::path::PathBuf> {
    let name = if update { "claude-hook-update-declined" } else { "claude-hook-declined" };
    config::data_dir().map(|d| d.join(name))
}

#[tauri::command]
fn claude_hook_status() -> Result<HookStatus, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let path = claude::settings_path().ok_or("sin carpeta de Claude Code")?;
    let (status, hooked_exists, error) = match claude::read_settings(&path) {
        Ok(s) => (claude::status(&s, &exe), claude::hooked_exe_exists(&s), None),
        Err(e) => (claude::Status { installed: false, current: false, complete: false }, false, Some(e)),
    };
    Ok(HookStatus {
        status,
        declined: declined_file(false).is_some_and(|f| f.exists()),
        update_declined: declined_file(true).is_some_and(|f| f.exists()),
        // El instalado manda. Cualquier otro (compilado a mano) solo arregla un hook que
        // apunta a un exe que ya no está, para no pelearse con el instalado.
        auto_update: !cfg!(debug_assertions) && (install::is_installed_at(&exe) || !hooked_exists),
        error,
    })
}

/// Actualiza la ruta de un hook que el usuario ya había aceptado, sin añadir nada.
#[tauri::command]
fn claude_hook_repath() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let path = claude::settings_path().ok_or("sin carpeta de Claude Code")?;
    claude::repath(&path, &exe).map(|_| ())
}

/// Instala o amplía el hook (con copia de seguridad). Solo se llama tras el OK del usuario.
#[tauri::command]
fn claude_hook_install() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let path = claude::settings_path().ok_or("sin carpeta de Claude Code")?;
    claude::install(&path, &exe)?;
    for f in [false, true].into_iter().filter_map(declined_file) {
        let _ = std::fs::remove_file(f);
    }
    Ok(())
}

/// Quita el hook (con copia de seguridad) y no vuelve a ofrecerlo solo. Solo se llama tras el OK
/// del usuario.
#[tauri::command]
fn claude_hook_uninstall() -> Result<(), String> {
    let path = claude::settings_path().ok_or("sin carpeta de Claude Code")?;
    claude::uninstall(&path)?;
    claude_hook_decline(false);
    Ok(())
}

/// El usuario rechazó el aviso: no se vuelve a preguntar.
#[tauri::command]
fn claude_hook_decline(update: bool) {
    if let Some(f) = declined_file(update) {
        if let Some(d) = f.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(f, "");
    }
}

fn set_app_id() {
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    // Si fallara, solo se perdería la agrupación en la barra de tareas.
    let _ = unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(install::APP_ID)) };
}

/// Tiempo de sobra para que la interfaz recoja las shells lanzadas al empezar.
const UNCLAIMED_LIMIT: Duration = Duration::from_secs(30);

/// Lanza ya las shells de la sesión: arrancan mientras se crea la ventana. La configuración se lee
/// aquí, antes que la interfaz, para que no la creen las dos a la vez la primera vez.
fn launch_session(ptys: &Arc<PtyManager>) -> EarlyShells {
    let early = EarlyShells::default();
    if let Some(dir) = config::data_dir() {
        let config = config::load_config(&dir.join("config.json")).config;
        ptys.set_history_limit(config.history_limit);
        let session = config::load_session(&dir.join("session.json"));
        early.launch(ptys, pty::early::plan(&session, &config, |k| k.path().is_some()));
    }
    early
}

pub fn run() {
    let start = StartTime(Instant::now());

    // Instalado, el proceso lleva el mismo identificador que el acceso del menú Inicio
    // (notificaciones y anclado a la barra de tareas van con el nombre y el icono de Kuro).
    if install::is_installed() {
        set_app_id();
    }

    // Instancia única: si la tubería ya existe, hay otro Kuro abierto. Se le pide que
    // se ponga delante y se termina sin abrir ventana.
    let pipe_name = hook::pipe_name();
    let pipe = tauri::async_runtime::block_on(async { hook::pipe::bind(&pipe_name) });
    let pipe = match pipe {
        Ok(p) => Some(p),
        Err(e) => {
            allow_foreground();
            if hook::send(&Message::Activate).is_ok() {
                return;
            }
            eprintln!("tubería: no se pudo crear ({e}); sigo sin hook");
            None
        }
    };

    let ptys = Arc::new(PtyManager::new());
    let early = launch_session(&ptys);
    let loaded = AtomicBool::new(false);

    tauri::Builder::default()
        .manage(start)
        .manage(ptys)
        .manage(early)
        .manage(dirwatch::DirWatcher::default())
        .manage(filewatch::FileWatcher::default())
        .manage(pdfkeys::PdfKeys::default())
        .setup(move |app| {
            // Si la interfaz no llegara a cargar, las shells lanzadas se quedarían ahí para nada.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(UNCLAIMED_LIMIT);
                handle.state::<EarlyShells>().discard(&handle.state::<Arc<PtyManager>>());
            });
            // La ventana nace escondida (`visible: false`) para colocarla antes de que se vea.
            if let Some(w) = app.get_webview_window("main") {
                if let Some(s) = config::data_dir().and_then(|d| winstate::load(&d.join("window.json"))) {
                    winstate::restore(&w, &s);
                }
                let _ = w.show();
                let _ = w.set_focus();
            }
            if let Some(pipe) = pipe {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(hook::pipe::serve(pipe_name, pipe, move |m| {
                    on_pipe_message(&handle, m)
                }));
            }
            if let Some(dir) = config::data_dir() {
                let handle = app.handle().clone();
                config::watch::spawn(&dir, move || {
                    let _ = handle.emit("kuro-config-changed", ());
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty_spawn,
            pty_write,
            pty_resize,
            pty_close,
            pty_busy,
            shells_available,
            config_get,
            config_path,
            config_set_font_size,
            config_set_word_wrap,
            session_get,
            session_save,
            app_exit,
            app_ready,
            prompt_info,
            launch_command,
            changes_list,
            changes_diff,
            dir_watch,
            file_read,
            file_write,
            file_watch,
            file_unwatch,
            file_bytes,
            path_kind,
            history_read,
            path_complete,
            files_exist,
            open_url,
            notify_show,
            claude_hook_status,
            claude_hook_install,
            claude_hook_uninstall,
            claude_hook_repath,
            claude_hook_decline,
            pdfkeys::pdf_focus
        ])
        .on_page_load(move |view, load| {
            // Al recargarse la página (no en la primera carga) nadie atiende ya las shells de antes,
            // y la interfaz va a abrir otras. Kuro corta `F5` y compañía; esto es por si se recarga por otra vía.
            if load.event() == tauri::webview::PageLoadEvent::Started && loaded.swap(true, Ordering::Relaxed) {
                view.state::<Arc<PtyManager>>().close_all();
                view.state::<pdfkeys::PdfKeys>().reset();
            }
        })
        .on_window_event(|window, event| {
            // La interfaz decide si se cierra (pide confirmación si hay programas en marcha).
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("kuro-close-requested", ());
            }
        })
        .build(tauri::generate_context!())
        .expect("no se pudo crear la app")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<Arc<PtyManager>>().shutdown();
            }
        });
}

/// Deja que el Kuro ya abierto se ponga delante: Windows solo deja hacerlo al
/// proceso que el usuario acaba de lanzar, que es este.
fn allow_foreground() {
    use windows::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY};
    unsafe {
        let _ = AllowSetForegroundWindow(ASFW_ANY);
    }
}
