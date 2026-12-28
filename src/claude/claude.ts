// Pegamento de Claude Code con la interfaz: recibe los eventos del hook (tubería), lleva el
// estado de cada pestaña, saca las notificaciones y ofrece instalar el hook.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { confirmDialog } from "../tabs/confirm";
import { placeTitle, type TabsModel } from "../tabs/model";
import { toast } from "../ui";
import { awaitsMessage, nextState, noticeText, resumeCommand, sessionId, type ClaudeState } from "./state";

interface HookMessage {
  tab: string;
  event: string;
  payload: unknown;
}

interface HookStatus {
  installed: boolean;
  current: boolean;
  complete: boolean;
  declined: boolean;
  updateDeclined: boolean;
  autoUpdate: boolean;
  error: string | null;
}

export interface ClaudeOptions {
  model: TabsModel;
  // Algo cambió en una pestaña: hay que repintar su indicador.
  onChange: () => void;
  // Un clic en una notificación llevó a la pestaña `id`.
  onOpenTab: (id: number) => void;
}

export interface ClaudeTracker {
  stateOf(id: number): ClaudeState;
  // ¿Se sabe seguro que Claude espera un mensaje ahí? Sin hook no se sabe nunca.
  canWrite(id: number): boolean;
  // Entrar en una pestaña quita su "terminado".
  seen(id: number): void;
  // Se escribió `claude` en esa pestaña: hay Claude aunque el hook aún no haya avisado.
  started(id: number): void;
  // Se acabó el comando `claude` de esa pestaña (o se cerró): ya no hay Claude.
  gone(id: number): void;
  // Comando para seguir la conversación que hay en esa pestaña, si hay Claude.
  resumeCommand(id: number): string | undefined;
  // Se escribió un comando en una pestaña: si es `claude`, ofrece instalar el hook.
  offerHook(): Promise<void>;
  // Desde la paleta: instalar o reinstalar el hook, siempre con su confirmación.
  installHook(): Promise<void>;
  // Desde la paleta: quitar el hook, con su confirmación.
  uninstallHook(): Promise<void>;
  hookInstalled(): Promise<boolean>;
}

const DIALOG_LINES = [
  "SessionStart y SessionEnd: saber cuándo abres y cierras Claude.",
  "UserPromptSubmit: saber cuándo empieza a trabajar.",
  "Notification: saber cuándo necesita tu permiso o una respuesta.",
  "Stop: saber cuándo ha terminado.",
  "PostToolUse y PostToolUseFailure: saber que sigue tras darle un permiso.",
];

export function createClaude(opts: ClaudeOptions): ClaudeTracker {
  const states = new Map<number, ClaudeState>();
  const sessions = new Map<number, string>(); // conversación de cada pestaña (la da el hook)
  const stateOf = (id: number): ClaudeState => states.get(id) ?? "none";

  function set(id: number, s: ClaudeState): void {
    if (s === "none") {
      states.delete(id);
      sessions.delete(id);
    } else states.set(id, s);
    const tab = opts.model.tabs.find((t) => t.id === id);
    if (tab) tab.claude = s !== "none"; // cambia su título
    opts.onChange();
  }

  const isActive = (id: number) => id === opts.model.activeId && document.hasFocus();

  void listen<HookMessage>("kuro-hook", (e) => {
    console.log("[kuro] hook", e.payload); // lo leen las pruebas
    const { tab, event, payload } = e.payload;
    const id = Number(tab);
    const t = opts.model.tabs.find((x) => x.id === id);
    if (!t) return; // la pestaña ya no existe: se ignora sin molestar
    const next = nextState(stateOf(id), event, payload);
    const session = sessionId(payload);
    if (session) sessions.set(id, session);
    // Si ya estás mirando esa pestaña, "terminado" no tiene que quedarse esperándote.
    set(id, next.state === "done" && isActive(id) ? "idle" : next.state);
    if (next.notice) {
      const { title, body } = noticeText(next.notice, t.name ?? placeTitle(t), opts.model.numberOf(id));
      invoke("notify_show", { id: `tab-${id}`, title, body }).catch((err) => console.error("[kuro] aviso", err));
    }
  });

  void listen<string>("kuro-notification-click", (e) => {
    console.log("[kuro] clic en la notificación", e.payload); // lo leen las pruebas
    const m = /^tab-(-?\d+)$/.exec(e.payload);
    if (m && opts.model.tabs.some((t) => t.id === Number(m[1]))) opts.onOpenTab(Number(m[1]));
  });

  // Al volver a la ventana, la pestaña activa deja de tener "terminado" pendiente.
  window.addEventListener("focus", () => {
    if (opts.model.activeId !== null) seen(opts.model.activeId);
  });

  function seen(id: number): void {
    if (stateOf(id) === "done") set(id, "idle");
  }

  let offering = false;
  // Enseña qué va a cambiar y, solo si se acepta, instala. `asked`: lo pidió el usuario, así
  // que se ofrece aunque ya esté o lo rechazara antes, y cancelar no cuenta como rechazo.
  async function offer(asked: boolean): Promise<void> {
    if (offering) return;
    offering = true;
    try {
      const st = await invoke<HookStatus>("claude_hook_status");
      if (st.error) return void toast(st.error);
      const update = st.installed && !st.complete; // hook de antes de la 0.3.0
      if (!asked && (update ? st.updateDeclined : st.installed || st.declined)) return;
      const ok = await confirmDialog(
        update
          ? "Kuro ya puede quitar el ámbar de la pestaña en cuanto Claude sigue tras darle un permiso. Para eso añadirá a tu hook de ~/.claude/settings.json estas entradas, que ejecutan «kuro.exe --hook» al acabar cada herramienta sin hacer esperar a Claude:"
          : "Kuro puede avisarte cuando Claude termine o necesite tu permiso. Para eso añadirá a ~/.claude/settings.json unas entradas que ejecutan «kuro.exe --hook» en estos momentos:",
        update ? "Actualizar" : st.installed ? "Reinstalar" : "Añadir",
        {
          lines: update ? DIALOG_LINES.slice(-1) : DIALOG_LINES,
          footer:
            "No gasta tokens y solo actúa dentro de Kuro. Antes de tocar el archivo se guarda una copia de seguridad, y no se cambia nada más.",
          accept: true,
        },
      );
      if (!ok) {
        if (asked) return;
        await invoke("claude_hook_decline", { update });
        return void toast(
          update
            ? "No pasa nada: los avisos siguen como hasta ahora. Si cambias de idea: «Reinstalar el hook» en la paleta (Ctrl+Shift+P)."
            : "No pasa nada. Si cambias de idea: «Instalar el hook» en la paleta (Ctrl+Shift+P).",
        );
      }
      await invoke("claude_hook_install");
      toast("Listo. Se activa en la próxima sesión de Claude: sal de esta (/exit) y vuelve a abrirla.", 10000);
    } catch (e) {
      toast(`No se pudo instalar el hook: ${e}`);
    } finally {
      offering = false;
    }
  }

  async function uninstall(): Promise<void> {
    if (offering) return;
    offering = true;
    try {
      const ok = await confirmDialog(
        "Kuro quitará sus entradas de ~/.claude/settings.json. Dejará de avisarte cuando Claude termine o necesite tu permiso.",
        "Quitar",
        { footer: "Antes de tocar el archivo se guarda una copia de seguridad, y no se cambia nada más." },
      );
      if (!ok) return;
      await invoke("claude_hook_uninstall");
      toast("Hook quitado. Para volver a ponerlo: «Instalar el hook» en la paleta (Ctrl+Shift+P).");
    } catch (e) {
      toast(`No se pudo quitar el hook: ${e}`);
    } finally {
      offering = false;
    }
  }

  // Si Kuro cambió de sitio, las entradas del hook (ya aceptadas) se ponen al día solas.
  // Solo lo hace la versión instalada (o cualquiera, si el hook apunta a un exe que ya no existe).
  invoke<HookStatus>("claude_hook_status")
    .then((st) => {
      if (st.installed && !st.current && st.autoUpdate) return invoke("claude_hook_repath");
    })
    .catch(() => {});

  return {
    stateOf,
    // La conversación solo se conoce por el hook.
    canWrite: (id) => sessions.has(id) && awaitsMessage(stateOf(id)),
    seen,
    started(id) {
      if (!states.has(id)) set(id, "idle");
    },
    resumeCommand: (id) => (states.has(id) ? resumeCommand(sessions.get(id)) : undefined),
    gone(id) {
      if (states.has(id)) set(id, "none");
    },
    offerHook: () => offer(false),
    installHook: () => offer(true),
    uninstallHook: uninstall,
    hookInstalled: () =>
      invoke<HookStatus>("claude_hook_status")
        .then((st) => st.installed)
        .catch(() => false),
  };
}
