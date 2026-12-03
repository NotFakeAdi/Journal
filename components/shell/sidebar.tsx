"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "@/components/motion/reduced-motion";
import { openCommandPalette } from "@/components/command/palette-store";
import { useFocusMode } from "@/components/ui/focus-mode";
import { Icon } from "./icons";
import { LogoutButton } from "./logout-button";
import { MANAGE_NAV, PRIMARY_NAV, isNavActive, type NavItem } from "./nav-data";
import { openShortcutsHelp } from "./shortcuts-store";

const COLLAPSE_KEY = "journal:sidebar-collapsed";

function readCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Desktop left sidebar. Collapsible (icons only); the active item carries a sliding indicator, the same idea as `TabBar`'s underline, just on the vertical axis. */
/** Reads the URL, so it must render inside <Suspense> (see AppShell); the fallback is the same nav with no active item. */
export function ActiveSidebar() {
  return <Sidebar pathname={usePathname()} />;
}

export function Sidebar({ pathname }: { pathname: string }) {
  const reduced = useReducedMotion();
  const focusMode = useFocusMode();
  const groupId = useId();
  // Lazy initializer (correct as soon as this runs on the client), not an effect.
  const [collapsed, setCollapsed] = useState(readCollapsed);

  function toggleCollapsed() {
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  function renderItem(item: NavItem) {
    const active = isNavActive(pathname, item.href);
    return (
      <li key={item.href} className="relative">
        {active ? (
          <motion.span
            layoutId={reduced ? undefined : `${groupId}-rail`}
            transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }}
            className="absolute inset-y-0.5 left-0 w-[2px] bg-ink"
          />
        ) : null}
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          title={collapsed ? item.label : undefined}
          className={cn(
            "flex items-center gap-2.5 px-3 py-2 text-sm transition-colors",
            active ? "text-ink" : "text-muted hover:text-ink-2",
            collapsed && "justify-center px-0",
          )}
        >
          <Icon name={item.icon} />
          {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
        </Link>
      </li>
    );
  }

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-rule-soft bg-paper transition-[width] duration-200 md:flex",
        collapsed ? "w-16" : "w-60",
      )}
    >
      <div className={cn("flex h-14 items-center border-b border-rule-soft", collapsed ? "justify-center px-0" : "justify-between px-4")}>
        {collapsed ? (
          <span className="label text-ink">J</span>
        ) : (
          <Link href="/" className="headline text-lg">
            Journal
          </Link>
        )}
      </div>

      <div className={cn("flex flex-col gap-1 px-2 pt-3", collapsed && "items-center px-0")}>
        <Link
          href="/trades/new"
          className={cn(
            "flex items-center gap-2 border border-ink bg-ink px-3 py-2 text-sm font-medium text-paper hover:bg-ink-2",
            collapsed && "w-10 justify-center px-0",
          )}
          title="New trade"
        >
          <Icon name="plus" className="text-paper" />
          {collapsed ? <span className="sr-only">New trade</span> : "New trade"}
        </Link>
        <button
          type="button"
          onClick={() => openCommandPalette()}
          className={cn(
            "flex items-center gap-2.5 border border-rule-soft px-3 py-2 text-sm text-muted hover:border-ink hover:text-ink",
            collapsed && "w-10 justify-center px-0",
          )}
        >
          <Icon name="search" />
          {collapsed ? <span className="sr-only">Search</span> : <span className="flex-1 text-left">Search…</span>}
          {collapsed ? null : <kbd className="meta rounded-none border border-rule-soft px-1 text-[0.625rem]">⌘K</kbd>}
        </button>
      </div>

      <nav className="mt-4 flex-1 overflow-y-auto px-2" aria-label="Primary">
        <ul className="space-y-0.5">{PRIMARY_NAV.map(renderItem)}</ul>
        <p className={cn("label mb-1 mt-5 px-3 text-muted/70", collapsed && "sr-only")}>Manage</p>
        <ul className="space-y-0.5">{MANAGE_NAV.map(renderItem)}</ul>
      </nav>

      <div className={cn("flex flex-col gap-1 border-t border-rule-soft px-2 py-2", collapsed && "items-center px-0")}>
        <button
          type="button"
          onClick={focusMode.toggle}
          aria-pressed={focusMode.active}
          className={cn("flex items-center gap-2.5 px-3 py-2 text-sm text-muted hover:text-ink", collapsed && "w-10 justify-center px-0")}
          title="Focus mode (f)"
        >
          <Icon name="focus" />
          {collapsed ? <span className="sr-only">Focus mode</span> : "Focus mode"}
        </button>
        <button
          type="button"
          onClick={() => openShortcutsHelp()}
          className={cn("flex items-center gap-2.5 px-3 py-2 text-sm text-muted hover:text-ink", collapsed && "w-10 justify-center px-0")}
          title="Keyboard shortcuts (?)"
        >
          <Icon name="help" />
          {collapsed ? <span className="sr-only">Keyboard shortcuts</span> : "Keyboard shortcuts"}
        </button>
        <LogoutButton className={cn("label flex items-center gap-2.5 px-3 py-2 text-muted hover:text-ink", collapsed && "w-10 justify-center px-0")} />
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={cn("flex items-center gap-2.5 px-3 py-2 text-muted hover:text-ink", collapsed ? "w-10 justify-center px-0" : "")}
        >
          <Icon name="chevron" className={collapsed ? "" : "rotate-180"} />
          {collapsed ? null : <span className="text-sm">Collapse</span>}
        </button>
      </div>
    </aside>
  );
}
