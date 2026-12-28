import { describe, expect, it } from "vitest";
import { changesText, claudeButtons, claudeLabel, phaseText, worthWatching } from "./promptbar";

describe("promptbar", () => {
  it("formatea los cambios", () => {
    expect(changesText({ files: 4, added: 103, removed: 20 })).toBe("4 • +103 -20");
    expect(changesText({ files: 0, added: 0, removed: 0 })).toBe("0");
  });
  it("formatea la fase", () => {
    expect(phaseText({ current: 29, total: 40, name: "x", file: "29-x.md" })).toBe("29/40");
  });
  it("solo vigila si hay git o fases", () => {
    expect(worthWatching(null)).toBe(false);
    expect(worthWatching({ changes: null, phase: null })).toBe(false);
    expect(worthWatching({ changes: { files: 0, added: 0, removed: 0 }, phase: null })).toBe(true);
    expect(worthWatching({ changes: null, phase: { current: 1, total: 2, name: "a", file: "01-a.md" } })).toBe(true);
  });
  it("vigila si hay PROGRESS.md o comando de arrancar", () => {
    expect(worthWatching({ changes: null, phase: null, hasProgress: true })).toBe(true);
    expect(worthWatching({ changes: null, phase: null, launch: "npm start" })).toBe(true);
  });
  it("nombra el estado de Claude", () => {
    expect(claudeLabel("working")).toBe("Claude trabajando");
    expect(claudeLabel("idle")).toBe("Claude");
  });
});

describe("claudeButtons", () => {
  it("salen los botones que aplican", () => {
    expect(claudeButtons({ changes: null, phase: null, launch: "npm start", hasProgress: true })).toEqual(["probar", "progress"]);
    expect(claudeButtons({ changes: null, phase: null, launch: "npm start" })).toEqual(["probar"]);
    expect(claudeButtons({ changes: null, phase: null, hasProgress: true })).toEqual(["progress"]);
    const phase = { current: 1, total: 2, name: "a", file: "01-a.md" };
    expect(claudeButtons({ changes: null, phase, hasProgress: true })).toEqual(["progress", "phase"]);
    expect(claudeButtons({ changes: null, phase: null })).toEqual([]);
    expect(claudeButtons(null)).toEqual([]);
  });
});
