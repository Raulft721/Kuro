// Configuración (config.json): leerla, aplicarla en directo, zoom y shell por defecto.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { zoomedSize, DEFAULT_FONT, type ConfigReply, type KuroConfig } from "../config/config";
import type { ShellKind } from "../tabs/model";
import { toast } from "../ui";

export interface SettingsOptions {
  // Cambió algo que se ve en las pestañas abiertas (zoom o archivo editado a mano).
  onApply: (config: KuroConfig) => void;
  // Se releyó `config.json`.
  onReloaded: () => void;
}

export interface Settings {
  // Solo es válida después de `load`.
  readonly config: KuroConfig;
  // Shell de `+` y `Ctrl+T`: la de la configuración si está instalada.
  readonly defaultShell: ShellKind;
  availableShells(): Promise<ShellKind[]>;
  load(): Promise<void>;
  zoom(step: 1 | -1 | "reset"): void;
  // `Alt+Z`: partir o no las líneas largas de los archivos.
  toggleWrap(): void;
}

export function createSettings(options: SettingsOptions): Settings {
  let config: KuroConfig;
  let lastWarning: string | null = null;
  let defaultShell: ShellKind = "powershell";
  let shellsCache: Promise<ShellKind[]> | null = null;
  let ownWriteAt = 0;
  let zoomTimer: number | undefined;

  const availableShells = () => (shellsCache ??= invoke<ShellKind[]>("shells_available"));

  // Lee la configuración. El aviso de un JSON roto sale una vez por cada fallo distinto.
  async function load(): Promise<void> {
    const reply = await invoke<ConfigReply>("config_get");
    config = reply.config;
    if (reply.warning && reply.warning !== lastWarning) toast(reply.warning);
    lastWarning = reply.warning;
    document.documentElement.style.background = config.theme.background;
    document.body.style.background = config.theme.background;
    const shells = await availableShells();
    defaultShell = shells.includes(config.shell) ? config.shell : "powershell";
  }

  // Cambio de `config.json` guardado a mano: se aplica en directo.
  // Se ignora el eco de nuestro propio guardado del zoom.
  void listen("kuro-config-changed", async () => {
    if (zoomTimer !== undefined || Date.now() - ownWriteAt < 1000) return;
    await load();
    options.onApply(config);
    options.onReloaded();
  });

  // Zoom: cambia el tamaño en todas las pestañas y lo guarda en config.json (sin prisa,
  // para no escribir en cada paso de la rueda).
  function zoom(step: 1 | -1 | "reset"): void {
    const size = zoomedSize(config.fontSize, step, DEFAULT_FONT);
    if (size === config.fontSize) return;
    config = { ...config, fontSize: size };
    options.onApply(config);
    clearTimeout(zoomTimer);
    zoomTimer = window.setTimeout(() => {
      zoomTimer = undefined;
      ownWriteAt = Date.now();
      invoke("config_set_font_size", { size })
        .catch((e) => console.error("[kuro] zoom", e))
        .finally(() => (ownWriteAt = Date.now()));
    }, 400);
  }

  function toggleWrap(): void {
    config = { ...config, wordWrap: !config.wordWrap };
    options.onApply(config);
    ownWriteAt = Date.now();
    invoke("config_set_word_wrap", { on: config.wordWrap })
      .catch((e) => console.error("[kuro] líneas largas", e))
      .finally(() => (ownWriteAt = Date.now()));
  }

  return {
    get config() {
      return config;
    },
    get defaultShell() {
      return defaultShell;
    },
    availableShells,
    load,
    zoom,
    toggleWrap,
  };
}
