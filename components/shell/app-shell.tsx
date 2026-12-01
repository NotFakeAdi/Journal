"use client";

import { Suspense, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/format";
import { useFocusMode } from "@/components/ui/focus-mode";
import { CommandPalette } from "@/components/command/command-palette";
import { ActiveSidebar, Sidebar } from "./sidebar";
import { ActiveMobileNav, MobileNav } from "./mobile-nav";
import { ShortcutsHelp } from "./shortcuts-help";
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
  const [helpOpen, setHelpOpen] = useState(false);
  useShortcuts({ openHelp: () => setHelpOpen(true) });

  return (
    <div className="flex min-h-dvh">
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
        <main className={cn("flex-1", focusMode.active ? "mx-auto w-full max-w-2xl px-6 py-10" : "container-page py-8")}>
          {children}
        </main>
      </div>
      {focusMode.active ? (
        <button
          type="button"
          onClick={focusMode.exit}
          className="label fixed right-4 top-4 z-50 border border-rule-soft bg-paper px-2.5 py-1.5 text-muted hover:border-ink hover:text-ink"
        >
          Exit focus (Esc)
        </button>
      ) : null}
      <CommandPalette />
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
