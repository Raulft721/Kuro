# Integración de shell

Scripts que Kuro inyecta al abrir la shell para saber dónde empieza y termina cada comando, su código de salida y la carpeta actual. No tocan el perfil del usuario.

- `kuro.ps1` (PowerShell): se pasa con `-NoExit -EncodedCommand` después de cargar el perfil, así no depende de la directiva de ejecución. Envuelve `prompt` (OSC 133 A, B y D con código, OSC 7) y `PSConsoleHostReadLine` (OSC 133 C).
- cmd: no hay script; Kuro pone la variable `PROMPT` con secuencias `$e` (OSC 133 A, B y D, y OSC 7). cmd no sabe el código de salida ni avisa al ejecutar el comando.
- Comandos propios `ver` y `fase`: en PowerShell son funciones de `kuro.ps1`; en cmd, macros `doskey` que Kuro define al abrir con `cmd /k` (`pty/integration.rs`). Mandan `OSC 7777;<comando>;<carpeta>;<argumentos>`. `ver` lo recoge la interfaz; `fase` lo cambia Rust por su línea en el lector de la PTY (`pty/own.rs`).
- Historial (PowerShell): `kuro.ps1` sube `MaximumHistoryCount` al valor de la configuración (`KURO_HISTORY_LIMIT`) y manda `OSC 7777;history;;<ruta del archivo>`. `KURO_HISTORY_PATH` cambia el archivo (solo para pruebas).
- Cambio de tamaño (PowerShell): `kuro.ps1` asocia `Ctrl+Alt+Shift+F12` a poner al día la posición del prompt en PSReadLine; Kuro la manda antes de lo primero que se teclee tras cambiar el tamaño (`src/terminal/promptSync.ts`).
- Pestaña reabierta: `KURO_PREVIOUS` lleva la ruta de un archivo temporal con lo que tenía antes; la shell lo enseña y lo borra.
