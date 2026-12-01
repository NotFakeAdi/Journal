"use client";

import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";
import { WaveBars } from "./loaders";
import { ProgressRing } from "./progress-ring";

export type UploadMorphState = "idle" | "uploading" | "done" | "error";

/**
 * A button that morphs between idle → uploading (bars + progress) →
 * done/error, instead of swapping in a separate spinner element. Opacity
 * cross-fade between the small set of states via `AnimatePresence`.
 */
export function UploadMorph({
  state,
  progress,
  idleLabel = "Upload",
  onClick,
  disabled,
  className,
}: {
  state: UploadMorphState;
  /** 0–1, only used while `state === "uploading"`. */
  progress?: number;
  idleLabel?: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || state === "uploading"}
      aria-busy={state === "uploading"}
      className={cn(
        "relative inline-flex h-10 min-w-[7rem] items-center justify-center gap-2 overflow-hidden border px-4 text-sm font-medium transition-colors",
        state === "error" ? "border-danger text-danger" : "border-ink text-ink hover:bg-paper-2",
        className,
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        {state === "idle" ? (
          <motion.span key="idle" {...fade(reduced)} className="inline-flex items-center gap-2">
            {idleLabel}
          </motion.span>
        ) : state === "uploading" ? (
          <motion.span key="uploading" {...fade(reduced)} className="inline-flex items-center gap-2">
            <ProgressRing value={progress} size={16} strokeWidth={2} />
            <WaveBars />
          </motion.span>
        ) : state === "done" ? (
          <motion.span key="done" {...fade(reduced)} className="inline-flex items-center gap-2">
            <span aria-hidden>✓</span> Done
          </motion.span>
        ) : (
          <motion.span key="error" {...fade(reduced)} className="inline-flex items-center gap-2">
            <span aria-hidden>!</span> Failed — retry
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}

function fade(reduced: boolean) {
  return {
    initial: reduced ? false : { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: { duration: reduced ? 0 : 0.15 },
  } as const;
}
