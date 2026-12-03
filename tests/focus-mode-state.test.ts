import { describe, expect, it } from "vitest";
import {
  FOCUS_MODE_STORAGE_KEY,
  focusModeReducer,
  INITIAL_FOCUS_STATE,
  parseFocusActive,
  serializeFocusActive,
  type FocusState,
} from "@/components/ui/focus-mode-state";

describe("focus mode: persisted flag", () => {
  it("is only on for the exact stored '1'", () => {
    expect(parseFocusActive("1")).toBe(true);
    expect(parseFocusActive("0")).toBe(false);
    expect(parseFocusActive(null)).toBe(false);
    expect(parseFocusActive("true")).toBe(false);
    expect(parseFocusActive("")).toBe(false);
  });

  it("round-trips through serialize/parse", () => {
    expect(parseFocusActive(serializeFocusActive(true))).toBe(true);
    expect(parseFocusActive(serializeFocusActive(false))).toBe(false);
  });

  it("uses a namespaced key so it never collides with another tab preference", () => {
    expect(FOCUS_MODE_STORAGE_KEY).toBe("journal:focus-mode");
  });
});

describe("focus mode: reducer", () => {
  it("enters from idle and remembers the scroll position", () => {
    const next = focusModeReducer(INITIAL_FOCUS_STATE, { type: "enter" }, 420);
    expect(next).toEqual({ active: true, scrollY: 420 });
  });

  it("exits and clears the remembered scroll position", () => {
    const active: FocusState = { active: true, scrollY: 420 };
    const next = focusModeReducer(active, { type: "exit" }, 999);
    expect(next).toEqual({ active: false, scrollY: null });
  });

  it("toggle flips from off to on and back", () => {
    const entered = focusModeReducer(INITIAL_FOCUS_STATE, { type: "toggle" }, 10);
    expect(entered).toEqual({ active: true, scrollY: 10 });
    const exited = focusModeReducer(entered, { type: "toggle" }, 10);
    expect(exited).toEqual({ active: false, scrollY: null });
  });

  it("entering while already active is a no-op (same reference, scrollY not re-captured)", () => {
    const active: FocusState = { active: true, scrollY: 100 };
    const next = focusModeReducer(active, { type: "enter" }, 777);
    expect(next).toBe(active);
  });

  it("exiting while already inactive is a no-op (same reference)", () => {
    const next = focusModeReducer(INITIAL_FOCUS_STATE, { type: "exit" }, 777);
    expect(next).toBe(INITIAL_FOCUS_STATE);
  });

  it("ignores the current scroll position on an action that doesn't change state", () => {
    const active: FocusState = { active: true, scrollY: 50 };
    expect(focusModeReducer(active, { type: "enter" }, 999)).toBe(active);
  });
});
