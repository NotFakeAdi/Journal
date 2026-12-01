"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { cx } from "./ui";

/**
 * Focus mode: hides the app chrome (sidebar, top bar) and centres a writing
 * column, for long-form entry (trade notes, daily journal, reviews). Esc
 * exits. Persisted per `sessionStorage` — a per-tab preference, gone once
 * the tab/browser closes, never synced anywhere.
 */

const STORAGE_KEY = "journal:focus-mode";

type FocusModeApi = { active: boolean; enter: () => void; exit: () => void; toggle: () => void };

const FocusModeContext = createContext<FocusModeApi | null>(null);

function readStored(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false; // sessionStorage unavailable (private mode, etc.) — default to off
  }
}

export function FocusModeProvider({ children }: { children: ReactNode }) {
  // Lazy initializer, not an effect: correct as soon as this runs on the
  // client (`false` during SSR, same as the chrome it controls staying
  // mounted there).
  const [active, setActive] = useState(readStored);

  const set = useCallback((next: boolean) => {
    setActive(next);
    try {
      sessionStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") set(false);
    }
    document.addEventListener("keydown", onKey);
    document.documentElement.classList.add("focus-mode");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.documentElement.classList.remove("focus-mode");
    };
  }, [active, set]);

  const api = useMemo<FocusModeApi>(
    () => ({ active, enter: () => set(true), exit: () => set(false), toggle: () => set(!active) }),
    [active, set],
  );

  return <FocusModeContext.Provider value={api}>{children}</FocusModeContext.Provider>;
}

export function useFocusMode(): FocusModeApi {
  const ctx = useContext(FocusModeContext);
  if (!ctx) throw new Error("useFocusMode must be used inside <FocusModeProvider>.");
  return ctx;
}

/** Toggle button for the app shell / shortcuts help. Shows the current state and the `f` shortcut. */
export function FocusModeToggle({ className }: { className?: string }) {
  const { active, toggle } = useFocusMode();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={active}
      title="Focus mode (f)"
      className={cx(
        "label inline-flex h-8 items-center gap-1.5 border border-rule-soft px-2.5 text-muted transition-colors hover:border-ink hover:text-ink",
        active && "border-ink text-ink",
        className,
      )}
    >
      <span aria-hidden>◎</span> Focus
    </button>
  );
}
