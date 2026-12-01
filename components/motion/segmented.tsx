"use client";

import { motion } from "motion/react";
import { useId, useRef } from "react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";

export type SegmentedOption<T extends string> = { value: T; label: string; disabled?: boolean };

/**
 * An animated segmented control — `role="radiogroup"` of `role="radio"`
 * buttons with a sliding selection indicator. Arrow keys move the
 * selection (roving tabindex); Home/End jump to the ends. Needs a `motion`
 * shared-layout animation because the indicator must glide between two
 * buttons of different widths/positions, which a CSS transition alone
 * cannot track without knowing their layout.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const groupId = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function move(delta: number) {
    const enabled = options.filter((o) => !o.disabled);
    const idx = enabled.findIndex((o) => o.value === value);
    const next = enabled[(idx + delta + enabled.length) % enabled.length];
    if (next) {
      onChange(next.value);
      refs.current[next.value]?.focus();
    }
  }

  return (
    <div role="radiogroup" aria-label={label} className={cn("relative inline-flex gap-0.5 border border-rule-soft bg-paper-2 p-0.5", className)}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              refs.current[opt.value] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            tabIndex={active ? 0 : -1}
            id={`${groupId}-${opt.value}`}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                move(1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                move(-1);
              } else if (e.key === "Home") {
                e.preventDefault();
                onChange(options[0].value);
              } else if (e.key === "End") {
                e.preventDefault();
                onChange(options[options.length - 1].value);
              }
            }}
            className={cn(
              "relative z-10 h-7 min-w-[2.5rem] px-3 font-sans text-[0.8125rem] font-medium transition-colors disabled:opacity-40",
              active ? "text-paper" : "text-ink-2 hover:text-ink",
            )}
          >
            {active ? (
              <motion.span
                layoutId={reduced ? undefined : `${groupId}-indicator`}
                transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 36 }}
                className="absolute inset-0 -z-10 bg-ink"
              />
            ) : null}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
