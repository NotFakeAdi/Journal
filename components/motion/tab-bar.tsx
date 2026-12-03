"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useId, useRef } from "react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";

export type TabBarItem = {
  key: string;
  label: string;
  href?: string;
  onClick?: () => void;
  active: boolean;
  /** Id of the panel this tab reveals, for `aria-controls` — optional, backward-compatible. */
  controls?: string;
};

/**
 * A row of tabs with a sliding underline indicator. Each tab can be a plain
 * `<Link>` (route tabs) or a button (in-page tabs, e.g. the /search type
 * filter) — `TabBar` itself never navigates. The underline uses a `motion`
 * shared-layout animation for the same reason as `Segmented`: it has to
 * glide between tabs of different widths.
 *
 * Roving tabindex, mirroring `Segmented`: only the active tab is in the Tab
 * order; Left/Right (and Up/Down) move focus between tabs, Home/End jump to
 * the ends. Moving focus doesn't itself navigate/activate (a Link's own
 * Enter, or a button's own Enter/Space, does that) — manual activation, one
 * of the two models the ARIA tabs pattern allows.
 */
export function TabBar({ items, className }: { items: readonly TabBarItem[]; className?: string }) {
  const reduced = useReducedMotion();
  const groupId = useId();
  const refs = useRef<Record<string, HTMLElement | null>>({});

  function move(from: string, delta: number) {
    const idx = items.findIndex((it) => it.key === from);
    if (idx === -1) return;
    const next = items[(idx + delta + items.length) % items.length];
    refs.current[next.key]?.focus();
  }

  return (
    <div role="tablist" className={cn("flex items-center gap-5 border-b border-rule-soft", className)}>
      {items.map((item) => {
        const content = (
          <span className="relative inline-flex flex-col items-center pb-2.5 pt-1">
            <span className={cn("label transition-colors", item.active ? "text-ink" : "text-muted hover:text-ink-2")}>{item.label}</span>
            {item.active ? (
              <motion.span
                layoutId={reduced ? undefined : `${groupId}-underline`}
                transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 32 }}
                className="absolute inset-x-0 -bottom-px h-[2px] bg-ink"
              />
            ) : null}
          </span>
        );
        const onKeyDown = (e: React.KeyboardEvent) => {
          if (e.key === "ArrowRight" || e.key === "ArrowDown") {
            e.preventDefault();
            move(item.key, 1);
          } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
            e.preventDefault();
            move(item.key, -1);
          } else if (e.key === "Home") {
            e.preventDefault();
            refs.current[items[0].key]?.focus();
          } else if (e.key === "End") {
            e.preventDefault();
            refs.current[items[items.length - 1].key]?.focus();
          }
        };
        const common = {
          role: "tab" as const,
          "aria-selected": item.active,
          "aria-controls": item.controls,
          key: item.key,
          tabIndex: item.active ? 0 : -1,
          onKeyDown,
        };
        return item.href ? (
          <Link
            {...common}
            href={item.href}
            ref={(el) => {
              refs.current[item.key] = el;
            }}
          >
            {content}
          </Link>
        ) : (
          <button
            {...common}
            type="button"
            onClick={item.onClick}
            ref={(el) => {
              refs.current[item.key] = el;
            }}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
