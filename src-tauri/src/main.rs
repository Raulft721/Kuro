// Sin consola extra en Windows en release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `kuro.exe --hook <evento>`: avisa a la app abierta y termina, sin abrir ventana.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--hook") {
        std::process::exit(kuro_lib::hook::run_cli(args.get(1).map(String::as_str)));
    }
    // `kuro.exe --install-hook` / `--uninstall-hook`: instala o quita el hook de Claude Code.
    if let Some(flag @ ("--install-hook" | "--uninstall-hook")) = args.first().map(String::as_str) {
        std::process::exit(kuro_lib::claude::run_cli(flag == "--install-hook"));
    }
    kuro_lib::run()
}
