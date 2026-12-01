import type { IconName } from "./icons";

export type NavItem = { label: string; href: string; icon: IconName };

/** Primary nav, in order. Matches docs/AGENT-RULES.md's route map exactly. */
export const PRIMARY_NAV: NavItem[] = [
  { label: "Dashboard", href: "/", icon: "dashboard" },
  { label: "Trades", href: "/trades", icon: "trades" },
  { label: "Daily journal", href: "/daily", icon: "daily" },
  { label: "Calendar", href: "/calendar", icon: "calendar" },
  { label: "Reviews", href: "/reviews", icon: "reviews" },
  { label: "Analytics", href: "/analytics", icon: "analytics" },
  { label: "Accounts", href: "/accounts", icon: "accounts" },
  { label: "Strategies & setups", href: "/strategies", icon: "strategies" },
  { label: "Settings", href: "/settings", icon: "settings" },
];

/** Secondary ("Manage") nav group. */
export const MANAGE_NAV: NavItem[] = [
  { label: "Prop firms", href: "/prop-firms", icon: "firms" },
  { label: "Phases", href: "/phases", icon: "phases" },
  { label: "Rules", href: "/rules", icon: "rules" },
  { label: "Transactions", href: "/transactions", icon: "transactions" },
  { label: "Instruments", href: "/instruments", icon: "instruments" },
  { label: "Mistakes", href: "/mistakes", icon: "mistakes" },
  { label: "Import", href: "/import", icon: "import" },
  { label: "Export", href: "/export", icon: "export" },
  { label: "Shares", href: "/settings/shares", icon: "shares" },
];

/** Whether `pathname` is "on" a nav item: exact match, or the item's own subtree (but `/` only matches itself). */
export function isNavActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
