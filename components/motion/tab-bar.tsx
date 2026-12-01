"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useId } from "react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";

export type TabBarItem = { key: string; label: string; href?: string; onClick?: () => void; active: boolean };

/**
 * A row of tabs with a sliding underline indicator. Each tab can be a plain
 * `<Link>` (route tabs) or a button (in-page tabs, e.g. the /search type
 * filter) — `TabBar` itself never navigates. The underline uses a `motion`
 * shared-layout animation for the same reason as `Segmented`: it has to
 * glide between tabs of different widths.
 */
export function TabBar({ items, className }: { items: readonly TabBarItem[]; className?: string }) {
  const reduced = useReducedMotion();
  const groupId = useId();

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
        const common = { role: "tab" as const, "aria-selected": item.active, key: item.key };
        return item.href ? (
          <Link {...common} href={item.href}>
            {content}
          </Link>
        ) : (
          <button {...common} type="button" onClick={item.onClick}>
            {content}
          </button>
        );
      })}
    </div>
  );
}
