"use client";

import { useEffect, useState } from "react";
import { isMotionReduced, MOTION_EVENT, readMotionPreference } from "@/lib/ui/motion-preference";

function readReduced(): boolean {
  if (typeof window === "undefined") return false;
  return isMotionReduced(readMotionPreference(), window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Whether motion should be reduced right now: the owner's Motion setting (Settings → Appearance;
 * <html data-motion>) combined with the OS prefers-reduced-motion. CSS applies the same rule
 * globally (app/globals.css), so most components need nothing more; this hook is for the few
 * that branch in JS (CountUp, WaveBars, motion layout animations). `false` during SSR.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readReduced);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(readReduced());
    query.addEventListener("change", update);
    window.addEventListener(MOTION_EVENT, update);
    return () => {
      query.removeEventListener("change", update);
      window.removeEventListener(MOTION_EVENT, update);
    };
  }, []);
  return reduced;
}
