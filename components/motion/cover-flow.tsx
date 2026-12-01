"use client";

import { motion } from "motion/react";
import { useRef, useState } from "react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";

export type CoverFlowItem = { id: string; src: string; alt: string };

/**
 * A screenshot browser: the current image centred and scaled up, its
 * neighbours peeking at the sides. Keyboard ←/→ move the selection; on
 * touch, a horizontal drag beyond a threshold moves it (no external swipe
 * library). Images lazy-load via the native `loading="lazy"`. Under
 * `prefers-reduced-motion` it falls back to a plain horizontal strip with no
 * motion-driven layout, since the whole point of cover-flow is the
 * transform animation.
 */
export function CoverFlow({ items, className }: { items: CoverFlowItem[]; className?: string }) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const dragStartX = useRef<number | null>(null);

  if (!items.length) return null;

  function go(delta: number) {
    setIndex((i) => Math.min(items.length - 1, Math.max(0, i + delta)));
  }

  if (reduced) {
    return (
      <div className={cn("flex gap-3 overflow-x-auto pb-2", className)} role="list">
        {items.map((it) => (
          /* eslint-disable-next-line @next/next/no-img-element -- fallback strip, no need for next/image here */
          <img key={it.id} src={it.src} alt={it.alt} loading="lazy" className="h-48 shrink-0 border border-rule-soft object-cover" role="listitem" />
        ))}
      </div>
    );
  }

  return (
    <div
      className={cn("relative flex h-64 items-center justify-center overflow-hidden", className)}
      role="group"
      aria-label="Screenshots"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(1);
        if (e.key === "ArrowLeft") go(-1);
      }}
      onPointerDown={(e) => {
        dragStartX.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (dragStartX.current === null) return;
        const dx = e.clientX - dragStartX.current;
        dragStartX.current = null;
        if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
      }}
    >
      {items.map((it, i) => {
        const offset = i - index;
        if (Math.abs(offset) > 2) return null;
        return (
          <motion.div
            key={it.id}
            className="absolute"
            animate={{
              x: offset * 160,
              scale: offset === 0 ? 1 : 0.78,
              opacity: Math.abs(offset) > 1 ? 0 : offset === 0 ? 1 : 0.5,
              zIndex: 10 - Math.abs(offset),
            }}
            transition={{ type: "spring", stiffness: 300, damping: 32 }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- card-flow images are not LCP; lazy loading is enough */}
            <img src={it.src} alt={it.alt} loading="lazy" draggable={false} className="h-56 w-auto border border-rule-soft object-cover select-none" />
          </motion.div>
        );
      })}
      <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1.5 pb-1">
        {items.map((it, i) => (
          <button
            key={it.id}
            type="button"
            aria-label={`Show screenshot ${i + 1} of ${items.length}`}
            aria-current={i === index}
            onClick={() => setIndex(i)}
            className={cn("size-1.5 rounded-full", i === index ? "bg-ink" : "bg-rule")}
          />
        ))}
      </div>
    </div>
  );
}
