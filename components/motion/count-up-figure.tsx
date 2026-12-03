"use client";

import { CountUp } from "./count-up";

const money2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * A figure that counts up once on mount, usable from Server Components (the formatter lives
 * here, not in a prop). It always settles on the exact value, and renders the exact final text
 * for SSR, screen readers and reduced motion (see CountUp).
 */
export function CountUpFigure({
  value,
  kind,
  suffix = "",
  signed = false,
  className,
}: {
  value: number;
  kind: "money" | "r" | "int" | "pct";
  suffix?: string;
  signed?: boolean;
  className?: string;
}) {
  const format = (n: number) => {
    const sign = signed && n > 0 ? "+" : "";
    const body = kind === "money" ? money2.format(n) : kind === "r" ? n.toFixed(2) : kind === "pct" ? n.toFixed(1) : Math.round(n).toLocaleString("en-US");
    return `${sign}${body}${kind === "r" ? "R" : kind === "pct" ? "%" : ""}${suffix}`;
  };
  return <CountUp value={value} format={format} className={className} />;
}
