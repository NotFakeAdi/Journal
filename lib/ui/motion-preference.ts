/**
 * The owner's motion preference: "system" (follow prefers-reduced-motion, the default),
 * "full" (always animate, even if the OS asks to reduce motion) or "reduced" (never).
 * Stored in localStorage and applied as <html data-motion="…"> before first paint by
 * MOTION_BOOT_SCRIPT, so CSS (app/globals.css) and useReducedMotion read one source.
 * Pure and client-safe.
 */
export type MotionPreference = "system" | "full" | "reduced";
export const MOTION_STORAGE_KEY = "journal-motion";
export const MOTION_EVENT = "journal-motion-change";

export function parseMotionPreference(value: unknown): MotionPreference {
  return value === "full" || value === "reduced" ? value : "system";
}

/** Whether motion should be reduced, given the preference and the OS setting. */
export function isMotionReduced(pref: MotionPreference, systemReduces: boolean): boolean {
  return pref === "reduced" || (pref === "system" && systemReduces);
}

/** Inline, runs before paint: sets data-motion from storage (no flash of the wrong mode). */
export const MOTION_BOOT_SCRIPT = `try{var m=localStorage.getItem("${MOTION_STORAGE_KEY}");document.documentElement.dataset.motion=(m==="full"||m==="reduced")?m:"system"}catch(e){document.documentElement.dataset.motion="system"}`;

export function readMotionPreference(): MotionPreference {
  if (typeof document === "undefined") return "system";
  return parseMotionPreference(document.documentElement.dataset.motion);
}

export function setMotionPreference(pref: MotionPreference): void {
  try {
    localStorage.setItem(MOTION_STORAGE_KEY, pref);
  } catch {
    /* storage unavailable: still applies for this page */
  }
  document.documentElement.dataset.motion = pref;
  window.dispatchEvent(new Event(MOTION_EVENT));
}
