"use client";

import { createPortal } from "react-dom";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { focusModeReducer, INITIAL_FOCUS_STATE, parseFocusActive, serializeFocusActive, FOCUS_MODE_STORAGE_KEY } from "./focus-mode-state";

/**
 * Focus mode: hides the app chrome (sidebar, top bar) and centres a writing
 * column, for long-form entry (trade notes, daily journal, weekly/monthly
 * reviews). Esc exits, the `f` shortcut toggles it (`components/shell/
 * use-shortcuts.ts`). Persisted per `sessionStorage` — a per-tab preference,
 * gone once the tab/browser closes, never synced anywhere. Exiting restores
 * the scroll position from just before entering.
 *
 * The one shared provider for every editor (daily journal, weekly review,
 * monthly review): it used to be reimplemented per editor, each with its own
 * fixed-overlay markup and local state. A page that wants to show something
 * (its save status) inside the focus-mode chrome registers it with
 * `<FocusModeStatus>` instead of rendering its own overlay.
 */

type FocusModeApi = {
  active: boolean;
  enter: () => void;
  exit: () => void;
  toggle: () => void;
  /** The element in the focus-mode bar that <FocusModeStatus> portals into (set by AppShell's callback ref). */
  statusTarget: HTMLElement | null;
  setStatusTarget: (el: HTMLElement | null) => void;
};

const FocusModeContext = createContext<FocusModeApi | null>(null);

function readStored(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return parseFocusActive(sessionStorage.getItem(FOCUS_MODE_STORAGE_KEY));
  } catch {
    return false; // sessionStorage unavailable (private mode, etc.) — default to off
  }
}

export function FocusModeProvider({ children }: { children: ReactNode }) {
  // Lazy initializer, not an effect: correct as soon as this runs on the
  // client (`false` during SSR, same as the chrome it controls staying
  // mounted there).
  const [state, setState] = useState(() => ({ ...INITIAL_FOCUS_STATE, active: readStored() }));
  // The DOM node pages portal their status into. Set once by a callback ref; page content is never
  // copied into state (that re-rendered the shell on every keystroke and looped).
  const [statusTarget, setStatusTarget] = useState<HTMLElement | null>(null);
  // Remembers the scroll position entering captured, purely for the restore
  // effect below — never read during render, so it's safe to write outside
  // of it (an effect, same as `prev.current = state` patterns must be).
  const enteredScrollY = useRef<number | null>(null);

  const dispatch = useCallback((type: "enter" | "exit" | "toggle") => {
    setState((prev) => focusModeReducer(prev, { type }, typeof window === "undefined" ? 0 : window.scrollY));
  }, []);

  const enter = useCallback(() => dispatch("enter"), [dispatch]);
  const exit = useCallback(() => dispatch("exit"), [dispatch]);
  const toggle = useCallback(() => dispatch("toggle"), [dispatch]);

  // Persists the flag and restores the pre-entry scroll position, both
  // synchronized from `state` rather than performed inside `dispatch` —
  // keeps `dispatch` a pure state update and these as the side effects of
  // the state actually having changed.
  useEffect(() => {
    try {
      sessionStorage.setItem(FOCUS_MODE_STORAGE_KEY, serializeFocusActive(state.active));
    } catch {
      /* ignore */
    }
    if (state.active) {
      enteredScrollY.current = state.scrollY;
    } else if (enteredScrollY.current !== null) {
      const restoreTo = enteredScrollY.current;
      enteredScrollY.current = null;
      requestAnimationFrame(() => window.scrollTo(0, restoreTo));
    }
  }, [state.active, state.scrollY]);

  useEffect(() => {
    if (!state.active) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") exit();
    }
    document.addEventListener("keydown", onKey);
    document.documentElement.classList.add("focus-mode");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("focus-mode");
    };
  }, [state.active, exit]);

  const api = useMemo<FocusModeApi>(
    () => ({ active: state.active, enter, exit, toggle, statusTarget, setStatusTarget }),
    [state.active, enter, exit, toggle, statusTarget],
  );

  return <FocusModeContext.Provider value={api}>{children}</FocusModeContext.Provider>;
}

export function useFocusMode(): FocusModeApi {
  const ctx = useContext(FocusModeContext);
  if (!ctx) throw new Error("useFocusMode must be used inside <FocusModeProvider>.");
  return ctx;
}

/**
 * Shows its children (e.g. a save-status line) in the focus-mode bar while focus mode is on,
 * via a portal into the bar's slot: the editor keeps rendering it as part of its own tree, so
 * toggling focus mode never remounts the editor and nothing is copied into shared state.
 */
export function FocusModeStatus({ children }: { children: ReactNode }) {
  const { active, statusTarget } = useFocusMode();
  if (!active || !statusTarget) return null;
  return createPortal(children, statusTarget);
}
