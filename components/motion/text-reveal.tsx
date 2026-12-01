"use client";

import { type ReactNode } from "react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";

/** A subtle entrance for the `/enter` wordmark — opacity + a few pixels of rise, once on mount. CSS only; skipped entirely under reduced motion. */
export function TextReveal({ children, delayMs = 0, className }: { children: ReactNode; delayMs?: number; className?: string }) {
  const reduced = useReducedMotion();
  if (reduced) return <span className={className}>{children}</span>;
  return (
    <span
      className={cn("inline-block animate-[journal-text-reveal_0.6s_cubic-bezier(0.2,0.7,0.1,1)_both]", className)}
      style={{ animationDelay: `${delayMs}ms` }}
    >
      {children}
    </span>
  );
}
