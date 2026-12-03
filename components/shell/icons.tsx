import type { SVGProps } from "react";

/**
 * Minimal line-icon set for the app shell nav. No icon package is a
 * dependency here (none is installed) — a single stroke-based factory over
 * hand-drawn 20×20 paths keeps every glyph visually consistent (same
 * stroke width, same corner rounding) without pulling one in.
 */

const PATHS: Record<string, string> = {
  dashboard: "M3 3h6v8H3V3Zm8 0h6v5h-6V3ZM3 13h6v4H3v-4Zm8-3h6v7h-6v-7Z",
  trades: "M3 15l4-5 3 3 4-6 3 4M3 17h14",
  daily: "M4 3h9l3 3v11H4V3Zm9 0v3h3",
  calendar: "M4 4h12v13H4V4Zm0 4h12M7 2v4M13 2v4",
  reviews: "M10 3l2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 13.8 5.8 16l.8-4.7L3.2 8l4.7-.7L10 3Z",
  analytics: "M4 16V9m5 7V4m5 12v-5m5 5V7",
  accounts: "M3 6h14v10H3V6Zm0 0 1.5-3h11L17 6M13 11h3",
  strategies: "M10 2v16M2 10h16M10 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  settings: "M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM3 10h2m10 0h2M10 3v2m0 10v2M5.5 5.5l1.4 1.4m6.2 6.2 1.4 1.4M5.5 14.5l1.4-1.4m6.2-6.2 1.4-1.4",
  firms: "M4 17V6l6-3 6 3v11M4 17h12M8 10h1m2 0h1M8 13h1m2 0h1",
  phases: "M10 3 3 7l7 4 7-4-7-4ZM3 11l7 4 7-4M3 14l7 4 7-4",
  rules: "M10 3 4 5v5c0 4 3 6.5 6 7 3-.5 6-3 6-7V5l-6-2Zm-2.3 6.3 1.8 1.8 3-3.4",
  transactions: "M4 7h10l-2.5-2.5M16 13H6l2.5 2.5",
  instruments: "M5 3v10m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10-10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm0 4v10",
  mistakes: "M10 3 3 16h14L10 3Zm0 6v3m0 2.2v.1",
  import: "M10 13V3m0 10-3.5-3.5M10 13l3.5-3.5M4 15h12v2H4v-2Z",
  export: "M10 3v10m0-10 3.5 3.5M10 3 6.5 6.5M4 15h12v2H4v-2Z",
  shares: "M14 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm1.7-2.7 4.6-2.6M7.7 10.7l4.6 2.6",
  search: "M9 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12Zm5.2-1.8L17 16",
  menu: "M3 5h14M3 10h14M3 15h14",
  close: "M5 5l10 10M15 5 5 15",
  logout: "M8 17H4V3h4m4 10 4-4-4-4m4 4H6",
  plus: "M10 4v12M4 10h12",
  focus: "M3 7V4a1 1 0 0 1 1-1h3M17 7V4a1 1 0 0 0-1-1h-3M3 13v3a1 1 0 0 0 1 1h3m10-4v3a1 1 0 0 1-1 1h-3",
  chevron: "M7 5l6 5-6 5",
  help: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm0-4.3v-.4c0-.8.4-1.2 1-1.6.6-.4 1.1-.9 1.1-1.7 0-1.1-1-1.9-2.1-1.9s-2.1.8-2.1 1.9M10 14.6h.01",
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, className, ...rest }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      width={18}
      height={18}
      aria-hidden
      className={className}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
