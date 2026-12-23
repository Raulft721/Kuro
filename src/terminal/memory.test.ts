import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createTrimmer } from "./memory";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setup = () => {
  const gc = vi.fn(async () => {});
  return { gc, note: createTrimmer(gc, () => Date.now()) };
};

test("con poca salida no se limpia", () => {
  const { gc, note } = setup();
  note(1000);
  vi.advanceTimersByTime(60_000);
  expect(gc).not.toHaveBeenCalled();
});

test("tras una salida larga se limpia una sola vez, cuando la shell se calla", () => {
  const { gc, note } = setup();
  for (let i = 0; i < 50; i++) {
    note(100_000);
    vi.advanceTimersByTime(100);
  }
  expect(gc).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2000);
  expect(gc).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(gc).toHaveBeenCalledTimes(1);
});

test("sin `gc` no hace nada", () => {
  const note = createTrimmer(undefined);
  expect(() => note(10_000_000)).not.toThrow();
  expect(vi.getTimerCount()).toBe(0);
});
