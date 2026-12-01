"use client";

/**
 * Tiny pub/sub so anything (sidebar search button, mobile top bar, a nav
 * link) can open the command palette without prop-drilling it through the
 * whole shell. `CommandPalette` is mounted once in app/(app)/layout.tsx and
 * is the only subscriber that matters; callers just fire the event.
 */
const EVENT_NAME = "journal:command-palette:open";

export function openCommandPalette(initialQuery?: string) {
  window.dispatchEvent(new CustomEvent<string | undefined>(EVENT_NAME, { detail: initialQuery }));
}

export function subscribeCommandPaletteOpen(callback: (initialQuery?: string) => void): () => void {
  function handler(e: Event) {
    callback((e as CustomEvent<string | undefined>).detail);
  }
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}
