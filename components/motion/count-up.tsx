"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useReducedMotion } from "./reduced-motion";

/**
 * Animates from 0 to `value` once on mount, then stays put — it never
 * re-animates on re-render/re-mount of the same value, so a figure that
 * refreshes in place doesn't replay the count. The DOM always holds the
 * exact final formatted string (SSR, no-JS, reduced motion and screen
 * readers all see the real number — `aria-hidden` only on the animating
 * digits, with the true value in `aria-label` on the wrapper); JS only
 * repaints the visible text during the animation.
 */
export function CountUp({
  value,
  format = (n: number) => n.toLocaleString("en-GB"),
  durationMs = 700,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  durationMs?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const finalText = format(value);
  const [text, setText] = useState(finalText);
  const id = useId();
  const animatedOnce = useRef(false);

  useEffect(() => {
    if (reduced || animatedOnce.current) {
      setText(finalText);
      return;
    }
    animatedOnce.current = true;
    const start = performance.now();
    const from = 0;
    let frame = 0;
    function tick(now: number) {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      const current = from + (value - from) * eased;
      setText(format(t >= 1 ? value : current));
      if (t < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Animate once per mount for this value; a changed `value` prop updates the
    // final text immediately above rather than restarting the count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // If `value` changes after the initial animation, jump straight to it — no replay.
  useEffect(() => {
    if (animatedOnce.current || reduced) setText(finalText);
  }, [finalText, reduced]);

  return (
    <span className={className} aria-label={finalText} id={id}>
      <span aria-hidden className="tabular">
        {text}
      </span>
    </span>
  );
}
