// Estado de Claude Code en una pestaña, a partir de los eventos del hook. Sin DOM, para probarlo.

export type ClaudeState = "none" | "idle" | "working" | "waiting" | "done";

// Aviso que hay que sacar al cambiar de estado.
export type ClaudeNotice = "done" | "permission" | null;

export interface Transition {
  state: ClaudeState;
  notice: ClaudeNotice;
}

// Tipos de `Notification` que piden algo al usuario (permiso o respuesta).
const ASKING = new Set(["permission_prompt", "elicitation_dialog"]);
// Los que solo informan: `idle_prompt` llega a los 60 s de esperar tras terminar (ya se avisó
// con `Stop`) y `auth_success` no tiene que ver con el trabajo.
const INFO = new Set(["idle_prompt", "auth_success"]);

// ¿Está Claude esperando un mensaje? Solo entonces se le puede escribir: con un permiso en
// pantalla, un `Enter` lo aceptaría.
export const awaitsMessage = (s: ClaudeState): boolean => s === "idle" || s === "done";

// Siguiente estado de una pestaña al llegar `event` (con su carga JSON del hook).
export function nextState(prev: ClaudeState, event: string, payload: unknown): Transition {
  switch (event) {
    case "SessionStart":
      return { state: "idle", notice: null };
    case "UserPromptSubmit":
      return { state: "working", notice: null };
    case "Notification": {
      const type = notificationType(payload);
      // Tras cortar a Claude con `Esc` no llega `Stop`: este aviso dice que está a la espera.
      if (type === "idle_prompt" && (prev === "working" || prev === "waiting")) return { state: "idle", notice: null };
      if (type !== null && INFO.has(type)) return { state: prev, notice: null };
      // Sin tipo conocido solo se cree si Claude estaba trabajando; con tipo de petición, siempre
      // (Kuro pudo abrirse con la sesión ya empezada).
      const asking = type !== null && ASKING.has(type);
      if (asking || prev === "working" || prev === "waiting") {
        return { state: "waiting", notice: "permission" };
      }
      return { state: prev, notice: null };
    }
    // Ha acabado una herramienta: si se esperaba un permiso, ya está dado. Llegan sin orden fijo
    // (el hook va con `async`), así que en los demás estados no cambian nada.
    case "PostToolUse":
    case "PostToolUseFailure":
      return { state: prev === "waiting" ? "working" : prev, notice: null };
    case "Stop":
      return { state: "done", notice: "done" };
    case "SessionEnd":
      return { state: "none", notice: null };
    default:
      return { state: prev, notice: null };
  }
}

function notificationType(payload: unknown): string | null {
  if (typeof payload === "object" && payload !== null) {
    const t = (payload as Record<string, unknown>).notification_type;
    if (typeof t === "string") return t;
  }
  return null;
}

// ¿Es el comando que se acaba de escribir el de Claude Code? (`claude`, `claude --resume`…)
export function isClaudeCommand(command: string): boolean {
  return /^claude(\.exe|\.cmd)?(\s|$)/i.test(command.trim().replace(/^[&.]\s+/, "").replace(/^["']|["']$/g, ""));
}

// Texto de la notificación: título y cuerpo con el nombre del proyecto y el número de pestaña.
export function noticeText(notice: "done" | "permission", project: string, num: number): { title: string; body: string } {
  return {
    title: notice === "done" ? "Claude ha terminado" : "Claude necesita tu permiso",
    body: `${project} (pestaña ${num})`,
  };
}

// Conversación a la que pertenece un aviso del hook. Se va a escribir en la shell: solo se
// acepta si tiene la forma de un identificador.
export function sessionId(payload: unknown): string | null {
  const id = typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>).session_id : null;
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/.test(id) ? id : null;
}

// Comando para seguirla. Sin saber cuál era (hook sin instalar), la última de la carpeta.
export const resumeCommand = (id: string | undefined): string => (id ? `claude --resume ${id}` : "claude --continue");
