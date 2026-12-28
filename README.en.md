<p align="center"><img src="icono.png" width="96" alt="Kuro"></p>

# Kuro

<p align="center"><a href="README.md">Español</a> · <b>English</b></p>

**The Windows 11 terminal that tells you when Claude Code finishes or needs your permission.**

Keep working in another tab: Claude's tab changes color and you get a Windows notification. It is also an everyday terminal without Claude Code. Lightweight, built with Tauri 2, Rust and TypeScript.

> **Beta.** It works, but expect rough edges. The interface is in Spanish only.

![Claude's tab goes from working to amber when it asks for permission, and to green when it finishes](capturas/demo.gif)

*Demo with a simulated Claude Code session; the tab states are Kuro's own.*

![Command blocks](capturas/terminal.webp)

![Grid view](capturas/grid.webp)

## Features

- **Claude Code integration** (optional): tab status, and Windows notifications when it finishes or needs your permission. One click opens `PROGRESS.md` or the current phase of your plan, or sends `/remote-control` to Claude.
- **Numbered tabs** you can rename, color, reorder and reopen. The session is restored on startup.
- **Grid view** with terminals and files side by side.
- **Command blocks**: failed commands show the first line of the error in red, with the details one click away. Copy the command, copy the output or run it again.
- **Inline suggestions** from your PowerShell history and the files on disk, and "did you mean…?" for typos.
- **File viewer** (`ver <file>`): rendered or raw Markdown, code, images and PDF. It reloads when the file changes and marks the changed lines.
- **Git changes** next to the prompt, with a diff panel.
- **Clickable paths and URLs**.
- **Drop files** on a terminal to type their path.
- **Command palette** (`Ctrl+Shift+P`).

It supports Windows PowerShell 5.1 and cmd. PowerShell 7 is offered if installed, but suggestions have not been tested with it.

Design goals: under 1 s to start and under 150 MB of RAM with 3 tabs, with no continuous polling.

## Install

Download the installer from the **Releases** section of this repository, or build it yourself (see below).

The installer is **not code-signed**, so SmartScreen may show "Windows protected your PC": choose **More info** → **Run anyway**. It installs for your user only and needs no administrator rights. To update, run the new installer on top.

## Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+T` / `Ctrl+W` | New tab / close tab |
| `Ctrl+Shift+T` | Reopen the last closed tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+1`…`Ctrl+8`, `Ctrl+9` | Go to that tab / the last one |
| `Ctrl+Shift+G` | Grid view |
| `Ctrl+Shift+P` | Command palette |
| `Ctrl+C` / `Ctrl+V` | Copy the selection (interrupts if there is none) / paste |
| `Ctrl+F` | Search |
| `Ctrl++`, `Ctrl+-`, `Ctrl+0`, `Ctrl+wheel` | Zoom |
| `Tab` or `→` | Accept the suggestion |
| `Ctrl+click` | Open a path or link |
| `Alt+Z` | Wrap long lines in the viewer |
| `F5` | Reload the file in the viewer |

Settings live in `%APPDATA%\Kuro\config.json`.

## What it changes on your computer

- **PowerShell**: Kuro injects its shell integration when it opens a shell. It does not edit your profile.
- **Claude Code**: the first time it detects `claude`, Kuro asks before adding its hook to `~/.claude/settings.json`, and makes a backup first. The hook only runs `kuro.exe --hook <event>` locally. Remove it from the command palette ("Quitar el hook de Claude Code"), with `kuro.exe --uninstall-hook` or when uninstalling.

## Known limitations

- After you accept a Claude Code permission request, the tab stays amber until that tool finishes.
- In cmd there is no permanent history and no "did you mean…?".

## Build

You need [Node.js](https://nodejs.org) 22.12 or later, [Rust](https://rustup.rs) (stable) and the Visual Studio C++ Build Tools.

```powershell
npm install
npm run tauri dev      # development
npm run tauri build    # installer in src-tauri/target/release/bundle/nsis/
```

Tests:

```powershell
npm run build
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

## License

[MIT](LICENSE) · [Privacy policy (in Spanish)](PRIVACIDAD.md)
