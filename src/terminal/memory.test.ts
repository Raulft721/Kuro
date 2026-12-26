import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { COMMAND_WEIGHT, createTrimmer } from "./memory";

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

test("tras varios comandos cortos se limpia una sola vez, cuando la shell se calla", () => {
  const { gc, note } = setup();
  for (let i = 0; i < 15; i++) {
    note(COMMAND_WEIGHT);
    vi.advanceTimersByTime(100);
  }
  expect(gc).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2000);
  expect(gc).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(gc).toHaveBeenCalledTimes(1);
});

test("si la shell no se calla se limpia por el camino, sin repetirlo demasiado", () => {
  const { gc, note } = setup();
  for (let i = 0; i < 100; i++) {
    note(500_000);
    vi.advanceTimersByTime(30);
  }
  // 3 segundos: como mucho una cada medio segundo.
  expect(gc.mock.calls.length).toBeGreaterThanOrEqual(4);
  expect(gc.mock.calls.length).toBeLessThanOrEqual(6);
});

test("teclear no limpia nunca", () => {
  const { gc, note } = setup();
  for (let i = 0; i < 2000; i++) {
    note(60);
    vi.advanceTimersByTime(80);
  }
  vi.advanceTimersByTime(60_000);
  expect(gc).not.toHaveBeenCalled();
});

test("sin `gc` no hace nada", () => {
  const note = createTrimmer(undefined);
  expect(() => note(10_000_000)).not.toThrow();
  expect(vi.getTimerCount()).toBe(0);
});
