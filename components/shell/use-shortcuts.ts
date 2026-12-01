"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { openCommandPalette } from "@/components/command/palette-store";
import { useFocusMode } from "@/components/ui/focus-mode";

export type ShortcutHandlers = {
  openHelp: () => void;
};

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/**
 * Global keyboard shortcuts for the app shell. Ctrl/Cmd+K always works
 * (even while typing, like every command palette); everything else is
 * ignored while the focus is in a form field. `g <letter>` is a two-key
 * chord: pressing `g` arms a 900ms window for the next key.
 */
export function useShortcuts({ openHelp }: ShortcutHandlers) {
  const router = useRouter();
  const focusMode = useFocusMode();
  const chordArmed = useRef(false);
  const chordTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function disarm() {
      chordArmed.current = false;
      if (chordTimer.current) clearTimeout(chordTimer.current);
    }

    function onKeyDown(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCommandPalette();
        return;
      }
      if (isTyping(e.target) || mod || e.altKey) return;

      if (chordArmed.current) {
        disarm();
        const dest: Record<string, string> = { d: "/", t: "/trades", j: "/daily", r: "/reviews", a: "/analytics" };
        const href = dest[e.key.toLowerCase()];
        if (href) {
          e.preventDefault();
          router.push(href);
        }
        return;
      }

      switch (e.key) {
        case "g":
          chordArmed.current = true;
          chordTimer.current = setTimeout(disarm, 900);
          break;
        case "n":
          e.preventDefault();
          router.push("/trades/new");
          break;
        case "f":
          e.preventDefault();
          focusMode.toggle();
          break;
        case "?":
          e.preventDefault();
          openHelp();
          break;
        default:
          break;
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      disarm();
    };
  }, [openHelp, router, focusMode]);
}
