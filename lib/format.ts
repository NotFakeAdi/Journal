/** Date and number formatting for the public site. Client- and server-safe. */

const TZ = process.env.NEXT_PUBLIC_SITE_TIMEZONE || "UTC";

const long = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: TZ });
const short = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: TZ });
const monthYear = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: TZ });
const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: TZ });

export function formatDate(iso: string | null | undefined, style: "long" | "short" | "month" | "day" = "long"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  switch (style) {
    case "short":
      return short.format(d);
    case "month":
      return monthYear.format(d);
    case "day":
      return dayMonth.format(d);
    default:
      return long.format(d);
  }
}

export function isoDate(iso: string): string {
  return new Date(iso).toISOString();
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
}

/** Roman numerals for the masthead volume line. */
export function roman(n: number): string {
  const map: [number, string][] = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let out = "";
  let rest = Math.max(1, Math.floor(n));
  for (const [v, s] of map) {
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  }
  return out;
}
