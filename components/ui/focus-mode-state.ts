/**
 * Pure state for focus mode — no DOM, no React, so it's unit-testable without
 * jsdom (not configured in this project; see vitest.config.ts). The provider
 * in `focus-mode.tsx` is a thin React/DOM shell around this.
 */

export const FOCUS_MODE_STORAGE_KEY = "journal:focus-mode";

/** Reads the persisted flag (`sessionStorage.getItem(FOCUS_MODE_STORAGE_KEY)`). Anything but `"1"` is off. */
export function parseFocusActive(raw: string | null): boolean {
  return raw === "1";
}

/** Value to persist (`sessionStorage.setItem(FOCUS_MODE_STORAGE_KEY, ...)`). */
export function serializeFocusActive(active: boolean): string {
  return active ? "1" : "0";
}

export type FocusAction = { type: "enter" } | { type: "exit" } | { type: "toggle" };

export type FocusState = {
  active: boolean;
  /**
   * Scroll position to return to on exit, captured the moment we entered.
   * `null` while inactive (nothing to restore).
   */
  scrollY: number | null;
};

export const INITIAL_FOCUS_STATE: FocusState = { active: false, scrollY: null };

/**
 * Computes the next state for an enter/exit/toggle action. `currentScrollY`
 * is only consulted when the action switches focus mode on (it becomes the
 * position to restore later) — it's ignored on an action that leaves the
 * state unchanged, or that turns focus mode off.
 *
 * Same reference back when nothing changes (e.g. "enter" while already
 * active), so callers can skip a re-render/persist with `===`.
 */
export function focusModeReducer(state: FocusState, action: FocusAction, currentScrollY: number): FocusState {
  const nextActive = action.type === "toggle" ? !state.active : action.type === "enter";
  if (nextActive === state.active) return state;
  return nextActive ? { active: true, scrollY: currentScrollY } : { active: false, scrollY: null };
}
