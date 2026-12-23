import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSettler } from "./settle";

describe("createSettler", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("en una ráfaga atiende el primero y el último", () => {
    const run = vi.fn();
    const s = createSettler(run);
    for (let i = 0; i < 60; i++) {
      s.hit();
      vi.advanceTimersByTime(16);
    }
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("un cambio suelto es inmediato, y cancelar olvida el pendiente", () => {
    const run = vi.fn();
    const s = createSettler(run);
    s.hit();
    vi.advanceTimersByTime(500);
    s.hit();
    expect(run).toHaveBeenCalledTimes(2);
    s.hit();
    s.cancel();
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
