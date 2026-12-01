"use client";

import { cn } from "@/components/ui/format";

/** A monochrome SVG progress ring. `value` is 0–1; `indeterminate` spins it instead (disabled under reduced motion by the global rule). */
export function ProgressRing({
  value,
  size = 36,
  strokeWidth = 3,
  indeterminate = false,
  className,
  label,
}: {
  value?: number;
  size?: number;
  strokeWidth?: number;
  indeterminate?: boolean;
  className?: string;
  label?: string;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = indeterminate ? 0.25 : Math.min(1, Math.max(0, value ?? 0));
  const offset = circumference * (1 - pct);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(indeterminate ? "animate-spin motion-reduce:animate-none" : "", className)}
    >
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--rule-soft)" strokeWidth={strokeWidth} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: indeterminate ? undefined : "stroke-dashoffset 0.3s ease" }}
      />
    </svg>
  );
}
