"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/components/ui/format";
import { Drawer } from "@/components/motion/modal-transition";
import { openCommandPalette } from "@/components/command/palette-store";
import { useFocusMode } from "@/components/ui/focus-mode";
import { Icon } from "./icons";
import { LogoutButton } from "./logout-button";
import { MANAGE_NAV, PRIMARY_NAV, isNavActive } from "./nav-data";
import { openShortcutsHelp } from "./shortcuts-store";

/** Mobile top bar (menu, wordmark, search, new trade) + the bottom-sheet nav it opens. */
/** Reads the URL, so it must render inside <Suspense> (see AppShell); the fallback is the same nav with no active item. */
export function ActiveMobileNav() {
  return <MobileNav pathname={usePathname()} />;
}

export function MobileNav({ pathname }: { pathname: string }) {
  const focusMode = useFocusMode();
  const [open, setOpen] = useState(false);
  // `Drawer` (components/motion/modal-transition.tsx) handles Escape but not
  // initial focus or returning focus to the opener — done here instead.
  const openerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) closeRef.current?.focus();
    else openerRef.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
  }

  return (
    <>
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-rule-soft bg-paper px-3 md:hidden">
        <button ref={openerRef} type="button" onClick={() => setOpen(true)} aria-label="Open navigation" aria-expanded={open} className="p-2 text-ink">
          <Icon name="menu" width={22} height={22} />
        </button>
        <Link href="/" className="headline text-base">
          Journal
        </Link>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => openCommandPalette()} aria-label="Search" className="p-2 text-ink">
            <Icon name="search" width={20} height={20} />
          </button>
          <Link href="/trades/new" aria-label="New trade" className="p-2 text-ink">
            <Icon name="plus" width={20} height={20} />
          </Link>
        </div>
      </header>

      <Drawer open={open} onClose={close} side="bottom" title="Navigation">
        <div className="flex items-center justify-between border-b border-rule-soft px-4 py-3">
          <span className="label text-ink">Navigate</span>
          <button ref={closeRef} type="button" onClick={close} aria-label="Close" className="p-1 text-muted hover:text-ink">
            <Icon name="close" />
          </button>
        </div>
        <nav aria-label="Primary" className="overflow-y-auto p-2">
          <ul className="grid grid-cols-2 gap-1">
            {PRIMARY_NAV.map((item) => {
              const active = isNavActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={cn("flex items-center gap-2 border border-transparent px-3 py-2.5 text-sm", active ? "border-ink text-ink" : "text-muted")}
                  >
                    <Icon name={item.icon} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="label mb-1 mt-4 px-3 text-muted/70">Manage</p>
          <ul className="grid grid-cols-2 gap-1">
            {MANAGE_NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2.5 text-sm text-muted">
                  <Icon name={item.icon} />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-col gap-1 border-t border-rule-soft pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                focusMode.toggle();
              }}
              aria-pressed={focusMode.active}
              className="flex items-center gap-2.5 px-3 py-2.5 text-sm text-muted"
            >
              <Icon name="focus" />
              Focus mode
            </button>
            <button
              type="button"
              onClick={() => {
                close();
                openShortcutsHelp();
              }}
              className="flex items-center gap-2.5 px-3 py-2.5 text-sm text-muted"
            >
              <Icon name="help" />
              Keyboard shortcuts
            </button>
            <LogoutButton className="label flex items-center gap-2.5 px-3 py-2.5 text-muted" />
          </div>
        </nav>
      </Drawer>
    </>
  );
}
