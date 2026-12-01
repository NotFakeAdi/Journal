"use client";

import { useEffect, useState } from "react";

function readPreference(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Tracks `prefers-reduced-motion`. CSS already disables animation/transition
 * durations globally (see app/globals.css), so most components need nothing
 * more; this hook is for the handful of cases that branch in JS — skipping a
 * `motion` layout animation, or rendering a static final frame instead of
 * animating to it (CountUp, WaveBars). The initial value comes from a lazy
 * `useState` initializer (correct as soon as this runs on the client,
 * `false` during SSR) rather than being set from inside the effect below —
 * the effect only subscribes to later changes.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readPreference);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}
