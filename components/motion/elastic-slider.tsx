"use client";

import { motion, useMotionValue, useSpring } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";

/**
 * A range input whose thumb has a touch of spring overshoot when dragged —
 * the native `<input type="range">` stays the source of truth (keyboard,
 * screen readers, forms all work exactly as a normal range input), and a
 * `motion` spring value drives only the thumb's cosmetic transform on top
 * of it.
 */
export function ElasticSlider({
  label,
  min = 0,
  max = 100,
  step = 1,
  value,
  onChange,
  formatValue = (v: number) => String(v),
  className,
}: {
  label: string;
  min?: number;
  max?: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const id = useId();
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const pct = ((value - min) / (max - min)) * 100;
  const scale = useMotionValue(1);
  const springScale = useSpring(scale, { stiffness: 400, damping: 18 });

  useEffect(() => {
    scale.set(dragging ? 1.25 : 1);
  }, [dragging, scale]);

  return (
    <div className={cn("w-full", className)}>
      <div className="mb-1.5 flex items-center justify-between">
        <label htmlFor={id} className="label text-ink">
          {label}
        </label>
        <span className="meta tabular">{formatValue(value)}</span>
      </div>
      <div ref={trackRef} className="relative flex h-6 items-center">
        <div className="absolute inset-x-0 h-[2px] bg-rule-soft" />
        <div className="absolute left-0 h-[2px] bg-ink" style={{ width: `${pct}%` }} />
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onBlur={() => setDragging(false)}
          className="absolute inset-x-0 h-6 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-thumb]:size-0 [&::-moz-range-thumb]:size-0"
        />
        <motion.span
          aria-hidden
          style={{ left: `${pct}%`, scale: reduced ? 1 : springScale }}
          className="pointer-events-none absolute size-4 -translate-x-1/2 rounded-full border-2 border-ink bg-paper"
        />
      </div>
    </div>
  );
}
