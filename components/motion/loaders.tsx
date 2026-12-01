"use client";

import { cn } from "@/components/ui/format";

/**
 * Small inline loading/pending indicators. CSS keyframes only (defined in
 * app/globals.css as `journal-pulse-dot` / `journal-breath`), globally
 * disabled under `prefers-reduced-motion`. None of these loop forever on a
 * page that isn't actually waiting on something — mount them only while a
 * request/transition is pending.
 */

export function PulseDots({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-1", className)}>
      <span className="sr-only">{label}…</span>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          aria-hidden
          className="size-1.5 rounded-full bg-current"
          style={{ animation: "journal-pulse-dot 1s ease-in-out infinite", animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </span>
  );
}

/** A ring that breathes (scale + opacity) around pending content, e.g. a syncing indicator. */
export function BreathRing({ size = 10, className }: { size?: number; className?: string }) {
  return (
    <span className={cn("relative inline-block", className)} style={{ width: size, height: size }} aria-hidden>
      <span className="absolute inset-0 rounded-full border border-current" style={{ animation: "journal-breath 1.8s ease-in-out infinite" }} />
      <span className="absolute inset-[30%] rounded-full bg-current" />
    </span>
  );
}

/**
 * Animated bars for genuine background activity (uploading, importing a
 * CSV) — never a decorative loop. Height keyed off a fixed per-bar delay so
 * the sequence of bars reads as motion without any JS timers.
 */
export function WaveBars({ className, bars = 5 }: { className?: string; bars?: number }) {
  return (
    <span className={cn("inline-flex items-end gap-0.5", className)} style={{ height: 14 }} role="status" aria-label="Working">
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className="w-[3px] bg-current"
          style={{ height: "100%", animation: "journal-wave 0.9s ease-in-out infinite", animationDelay: `${i * 0.09}s` }}
        />
      ))}
    </span>
  );
}
