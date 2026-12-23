import { describe, expect, it } from "vitest";
import { isClaudeCommand, nextState, noticeText, type ClaudeState, resumeCommand, sessionId } from "./state";

const run = (events: [string, unknown?][], from: ClaudeState = "none") => {
  let s = from;
  const notices: (string | null)[] = [];
  for (const [ev, p] of events) {
    const t = nextState(s, ev, p);
    s = t.state;
    notices.push(t.notice);
  }
  return { s, notices };
};

describe("estados de Claude", () => {
  it("un turno normal: empieza, trabaja, termina y se cierra", () => {
    const r = run([["SessionStart"], ["UserPromptSubmit"], ["Stop"], ["SessionEnd"]]);
    expect(r.notices).toEqual([null, null, "done", null]);
    expect(r.s).toBe("none");
    expect(run([["SessionStart"], ["UserPromptSubmit"]]).s).toBe("working");
    expect(run([["SessionStart"], ["UserPromptSubmit"], ["Stop"]]).s).toBe("done");
  });

  it("pedir permiso mientras trabaja: esperando y aviso", () => {
    const r = run([["UserPromptSubmit"], ["Notification", { notification_type: "permission_prompt" }]]);
    expect(r.s).toBe("waiting");
    expect(r.notices[1]).toBe("permission");
  });

  it("una pregunta (elicitation) también cuenta, aunque no se hubiera visto el prompt", () => {
    const r = run([["Notification", { notification_type: "elicitation_dialog" }]], "idle");
    expect(r).toEqual({ s: "waiting", notices: ["permission"] });
  });

  it("sin tipo, solo cuenta si estaba trabajando", () => {
    expect(run([["Notification", { message: "x" }]], "working").s).toBe("waiting");
    expect(run([["Notification", {}]], "done")).toEqual({ s: "done", notices: [null] });
    expect(run([["Notification", "texto suelto"]], "idle").s).toBe("idle");
  });

  it("idle_prompt tras terminar no cambia nada ni avisa", () => {
    const r = run([["Notification", { notification_type: "idle_prompt" }]], "done");
    expect(r).toEqual({ s: "done", notices: [null] });
    expect(run([["Notification", { notification_type: "auth_success" }]], "working").s).toBe("working");
  });

  it("tras un permiso, terminar avisa igualmente", () => {
    const r = run([["UserPromptSubmit"], ["Notification", { notification_type: "permission_prompt" }], ["Stop"]]);
    expect(r.s).toBe("done");
    expect(r.notices).toEqual([null, "permission", "done"]);
  });

  it("eventos desconocidos no cambian nada", () => {
    expect(run([["Raro"]], "working")).toEqual({ s: "working", notices: [null] });
  });
});

describe("detección del comando", () => {
  it("reconoce claude con o sin argumentos", () => {
    for (const c of ["claude", "claude --resume", "  claude -p hola", "Claude.exe", "claude.cmd x", "& claude", '"claude"']) {
      expect(isClaudeCommand(c), c).toBe(true);
    }
  });
  it("no confunde otros comandos", () => {
    for (const c of ["claudette", "echo claude", "cd claude", "claude-code", "", "ver claude.md"]) {
      expect(isClaudeCommand(c), c).toBe(false);
    }
  });
});

describe("texto del aviso", () => {
  it("lleva el proyecto y el número de pestaña", () => {
    expect(noticeText("done", "juego", 3)).toEqual({ title: "Claude ha terminado", body: "juego (pestaña 3)" });
    expect(noticeText("permission", "juego", 3).title).toBe("Claude necesita tu permiso");
  });
});

describe("seguir la conversación", () => {
  it("solo acepta identificadores: va a la shell", () => {
    expect(sessionId({ session_id: "0b1c2d3e-1111-2222-3333-444455556666" })).toBe("0b1c2d3e-1111-2222-3333-444455556666");
    expect(sessionId({ session_id: "abcdefgh; rm x" })).toBeNull();
    expect(sessionId({ session_id: "--dangerously" })).toBeNull();
    expect(sessionId(null)).toBeNull();
  });
  it("sin saber cuál era, la última", () => {
    expect(resumeCommand("abc-12345")).toBe("claude --resume abc-12345");
    expect(resumeCommand(undefined)).toBe("claude --continue");
  });
});
