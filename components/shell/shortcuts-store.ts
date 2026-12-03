"use client";

/**
 * Tiny pub/sub (same shape as components/command/palette-store.ts) so any
 * focusable control — the sidebar, the mobile nav drawer — can open the
 * keyboard-shortcuts dialog, not only the `?` keydown in use-shortcuts.ts.
 * Without a focusable trigger the help screen was reachable only if you
 * already knew the shortcut existed.
 */
const EVENT_NAME = "journal:shortcuts-help:open";

export function openShortcutsHelp() {
  window.dispatchEvent(new CustomEvent(EVENT_NAME));
}

export function subscribeShortcutsHelpOpen(callback: () => void): () => void {
  function handler() {
    callback();
  }
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}
