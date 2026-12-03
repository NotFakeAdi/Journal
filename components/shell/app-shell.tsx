"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/format";
import { useFocusMode } from "@/components/ui/focus-mode";
import { CommandPalette } from "@/components/command/command-palette";
import { ActiveSidebar, Sidebar } from "./sidebar";
import { ActiveMobileNav, MobileNav } from "./mobile-nav";
import { ShortcutsHelp } from "./shortcuts-help";
import { subscribeShortcutsHelpOpen } from "./shortcuts-store";
import { useShortcuts } from "./use-shortcuts";

/**
 * The owner app shell: desktop sidebar + mobile top bar/drawer around the
 * page content, with the command palette and the shortcuts help overlay
 * mounted once here. In focus mode the chrome disappears and the content
 * column is centred and narrowed — a real conditional render, not a CSS
 * visibility hack, so the hidden chrome isn't still in the tab order.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const focusMode = useFocusMode();
  const { setStatusTarget } = focusMode;
  const [helpOpen, setHelpOpen] = useState(false);
  useShortcuts({ openHelp: () => setHelpOpen(true) });

  // Lets a focusable control (sidebar, mobile drawer) open the same dialog
  // the `?` keyboard shortcut does — see components/shell/shortcuts-store.ts.
  useEffect(() => subscribeShortcutsHelpOpen(() => setHelpOpen(true)), []);

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main-content"
        className="label sr-only bg-paper px-3 py-2 text-ink focus-visible:not-sr-only focus-visible:fixed focus-visible:left-4 focus-visible:top-4 focus-visible:z-[100] focus-visible:border focus-visible:border-ink"
      >
        Skip to content
      </a>
      {focusMode.active ? null : (
        <Suspense fallback={<Sidebar pathname="" />}>
          <ActiveSidebar />
        </Suspense>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {focusMode.active ? null : (
          <Suspense fallback={<MobileNav pathname="" />}>
            <ActiveMobileNav />
          </Suspense>
        )}
        <main
          id="main-content"
          tabIndex={-1}
          className={cn("flex-1", focusMode.active ? "mx-auto w-full max-w-2xl px-6 py-10" : "container-page py-8")}
        >
          {children}
        </main>
      </div>
      {focusMode.active ? (
        <div className="fixed right-4 top-4 z-50 flex items-center gap-3">
          <span ref={setStatusTarget} className="contents" />
          <button
            type="button"
            onClick={focusMode.exit}
            className="label border border-rule-soft bg-paper px-2.5 py-1.5 text-muted hover:border-ink hover:text-ink"
          >
            Exit focus (Esc)
          </button>
        </div>
      ) : null}
      <CommandPalette />
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
