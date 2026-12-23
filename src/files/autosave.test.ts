import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave } from "./autosave";

describe("createAutosave", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("guarda una vez al dejar de escribir", () => {
    const save = vi.fn(async () => {});
    const a = createAutosave(save);
    a.touch();
    vi.advanceTimersByTime(200);
    a.touch();
    vi.advanceTimersByTime(299);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("escribiendo sin parar guarda cada segundo", () => {
    const save = vi.fn(async () => {});
    const a = createAutosave(save);
    for (let t = 0; t < 3000; t += 100) {
      a.touch();
      vi.advanceTimersByTime(100);
    }
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(save.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("flush guarda ya y no repite; cancel no guarda", () => {
    const save = vi.fn(async () => {});
    const a = createAutosave(save);
    a.touch();
    void a.flush();
    vi.advanceTimersByTime(2000);
    expect(save).toHaveBeenCalledTimes(1);
    a.touch();
    a.cancel();
    vi.advanceTimersByTime(2000);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
