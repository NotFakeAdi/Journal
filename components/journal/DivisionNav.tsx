"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Division = "overview" | "forex" | "crypto";

function activeOf(pathname: string): Division {
  if (pathname.startsWith("/journal/forex")) return "forex";
  if (pathname.startsWith("/journal/crypto")) return "crypto";
  return "overview";
}

/**
 * Overview / Forex / Crypto tabs, always visible on every journal
 * page so readers can switch divisions without going back to /journal.
 */
export function DivisionNav() {
  const active = activeOf(usePathname() ?? "/journal");
  const items: { key: Division; href: string; label: string }[] = [
    { key: "overview", href: "/journal", label: "Overview" },
    { key: "forex", href: "/journal/forex", label: "Forex" },
    { key: "crypto", href: "/journal/crypto", label: "Crypto" },
  ];
  return (
    <nav aria-label="Journal sections" className="container-page mt-6 flex flex-wrap gap-2 border-b border-rule-soft pb-6">
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          aria-current={active === it.key ? "page" : undefined}
          className={`label border px-3 py-2 ${active === it.key ? "border-ink bg-ink text-paper" : "border-rule-soft hover:border-ink"}`}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
