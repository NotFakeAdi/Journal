"use client";

import { useId, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/format";

/**
 * Expand/collapse card. Animates height with the CSS `grid-template-rows:
 * 0fr → 1fr` trick (a plain `<details>`/height:auto cannot be animated, and
 * `grid-rows` avoids measuring the content in JS). Pure CSS transition, so
 * `prefers-reduced-motion` is already handled globally.
 */
export function Collapsible({
  title,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  children,
  className,
}: {
  title: ReactNode;
  defaultOpen?: boolean;
  /** Controlled mode; omit to let Collapsible manage its own state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const open = openProp ?? internalOpen;
  const panelId = useId();

  function toggle() {
    const next = !open;
    if (onOpenChange) onOpenChange(next);
    if (openProp === undefined) setInternalOpen(next);
  }

  return (
    <div className={cn("border border-rule-soft", className)}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="label text-ink">{title}</span>
        <span aria-hidden className={cn("text-muted transition-transform duration-200", open ? "rotate-180" : "")}>
          ▾
        </span>
      </button>
      <div
        id={panelId}
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
        className="grid overflow-hidden transition-[grid-template-rows] duration-[250ms] ease-[cubic-bezier(0.2,0.7,0.1,1)]"
      >
        <div className="min-h-0 overflow-hidden">
          <div className={cn("px-4 pb-4 text-sm text-ink-2", open ? "" : "invisible")} aria-hidden={!open}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
