"use client";

import { useSyncExternalStore } from "react";
import { Segmented } from "@/components/motion/segmented";
import { MOTION_EVENT, readMotionPreference, setMotionPreference, type MotionPreference } from "@/lib/ui/motion-preference";

const OPTIONS = [
  { value: "system", label: "Follow system" },
  { value: "full", label: "Always animate" },
  { value: "reduced", label: "Reduce" },
] as const;

function subscribe(cb: () => void) {
  window.addEventListener(MOTION_EVENT, cb);
  return () => window.removeEventListener(MOTION_EVENT, cb);
}

function systemReduces(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function subscribeSystem(cb: () => void) {
  const q = window.matchMedia("(prefers-reduced-motion: reduce)");
  q.addEventListener("change", cb);
  return () => q.removeEventListener("change", cb);
}

/** Settings → Appearance: the owner's motion preference, saved in this browser. */
export function MotionSetting() {
  const pref = useSyncExternalStore<MotionPreference>(subscribe, readMotionPreference, () => "system");
  const osReduces = useSyncExternalStore(subscribeSystem, systemReduces, () => false);
  return (
    <div className="space-y-3">
      <Segmented label="Motion" options={OPTIONS} value={pref} onChange={(v) => setMotionPreference(v)} />
      <p className="text-sm text-muted">
        {pref === "system"
          ? osReduces
            ? "Your device asks for reduced motion, so animations are off. Choose “Always animate” to turn them on in Journal."
            : "Animations follow your device's setting, and are currently on."
          : pref === "full"
            ? "Animations are always on in this browser, even if your device asks for reduced motion."
            : "Animations are off in this browser."}{" "}
        Saved in this browser only.
      </p>
    </div>
  );
}
