<p align="center"><img src="icono.png" width="96" alt="Kuro"></p>

# Kuro

<p align="center"><b>Español</b> · <a href="README.en.md">English</a></p>

**La terminal para Windows 11 que te avisa cuando Claude Code termina o necesita tu permiso.**

Trabaja en otra pestaña mientras tanto: la de Claude cambia de color y salta un aviso de Windows. También sirve como terminal de diario sin Claude Code. Ligera, hecha con Tauri 2, Rust y TypeScript.

*A lightweight Windows 11 terminal that tells you when Claude Code finishes or needs your permission. The interface is in Spanish; [read this page in English](README.en.md).*

> **Beta.** Funciona, pero puede tener fallos. La interfaz está solo en español.

![La pestaña de Claude pasa de trabajando a ámbar cuando pide permiso y a verde cuando termina](capturas/demo.gif)

*Demostración con una sesión de Claude Code simulada; los estados de la pestaña son los de Kuro.*

![Bloques por comando](capturas/terminal.webp)

![Cuadrícula](capturas/grid.webp)

## Qué tiene

- **Integración con Claude Code** (opcional): estado en la pestaña y avisos de Windows cuando termina o necesita tu permiso. Con un clic abres `PROGRESS.md` o la fase actual del plan, o mandas `/remote-control` a Claude.
- **Pestañas numeradas** a las que puedes poner nombre y color, reordenar y reabrir. La sesión se recupera al abrir.
- **Cuadrícula** con terminales y archivos a la vez.
- **Bloques por comando**: si uno falla, sale la primera línea del error en rojo y el resto con un clic. Se puede copiar el comando, copiar la salida o repetirlo.
- **Sugerencias en gris** sacadas del historial de PowerShell y de los archivos que existen, y "¿Quisiste decir…?" para las erratas.
- **Visor de archivos** (`ver <archivo>`): Markdown renderizado o en RAW, código, imágenes y PDF. Se recarga cuando el archivo cambia y marca las líneas cambiadas.
- **Cambios de git** junto al prompt, con un panel de diferencias.
- **Rutas y enlaces** en los que se puede pulsar.
- **Soltar archivos** sobre una terminal escribe su ruta.
- **Paleta de comandos** (`Ctrl+Shift+P`).

Funciona con Windows PowerShell 5.1 y cmd. PowerShell 7 aparece si está instalado, pero las sugerencias no se han probado con él.

Objetivos de diseño: menos de 1 s de arranque y menos de 150 MB de RAM con 3 pestañas, sin sondeos continuos.

## Instalar

Descarga el instalador de la sección **Releases** de este repositorio o compílalo tú (más abajo).

El instalador **no está firmado**, así que SmartScreen puede enseñar "Windows protegió su PC": pulsa **Más información** → **Ejecutar de todos modos**. Se instala solo para tu usuario, sin permisos de administrador. Para actualizar, ejecuta el instalador nuevo encima.

## Atajos

| Atajo | Qué hace |
|---|---|
| `Ctrl+T` / `Ctrl+W` | Nueva pestaña / cerrar |
| `Ctrl+Shift+T` | Reabrir la última cerrada |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Pestaña siguiente / anterior |
| `Ctrl+1`…`Ctrl+8`, `Ctrl+9` | Ir a esa pestaña / a la última |
| `Ctrl+Shift+G` | Cuadrícula |
| `Ctrl+Shift+P` | Paleta de comandos |
| `Ctrl+C` / `Ctrl+V` | Copiar la selección (sin selección, interrumpe) / pegar |
| `Ctrl+F` | Buscar |
| `Ctrl++`, `Ctrl+-`, `Ctrl+0`, `Ctrl+rueda` | Zoom |
| `Tab` o `→` | Aceptar la sugerencia |
| `Ctrl+clic` | Abrir una ruta o un enlace |
| `Alt+Z` | Partir las líneas largas en el visor |
| `F5` | Volver a leer el archivo en el visor |

La configuración está en `%APPDATA%\Kuro\config.json`.

## Qué cambia en tu ordenador

- **PowerShell**: Kuro inyecta su integración al abrir la shell. No modifica tu perfil.
- **Claude Code**: la primera vez que detecta `claude`, Kuro pide permiso antes de añadir su hook a `~/.claude/settings.json`, y antes hace una copia de seguridad. El hook solo ejecuta `kuro.exe --hook <evento>` en tu ordenador. Se quita desde la paleta («Quitar el hook de Claude Code»), con `kuro.exe --uninstall-hook` o al desinstalar.

## Limitaciones conocidas

- Tras aceptar un permiso de Claude Code, la pestaña sigue en ámbar hasta que acaba esa herramienta.
- En cmd no hay historial permanente ni "¿Quisiste decir…?".

## Compilar

Hacen falta [Node.js](https://nodejs.org) 22.12 o posterior, [Rust](https://rustup.rs) (stable) y las Build Tools de C++ de Visual Studio.

```powershell
npm install
npm run tauri dev      # desarrollo
npm run tauri build    # instalador en src-tauri/target/release/bundle/nsis/
```

Tests:

```powershell
npm run build
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

## Licencia

[MIT](LICENSE) · [Política de privacidad](PRIVACIDAD.md)
