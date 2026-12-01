import { AppShell } from "@/components/shell/app-shell";
import { FocusModeProvider } from "@/components/ui/focus-mode";
import { ToastProvider } from "@/components/ui/toast";

/**
 * Owner application shell: sidebar/mobile nav, command palette, focus mode
 * and toasts, around every `/(app)` page. This layout itself reads no
 * request data (no cookies/headers), so it stays static; each page still
 * authorises itself with `requireOwnerPage()` inside its own `<Suspense>`
 * boundary, per docs/AGENT-RULES.md.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <FocusModeProvider>
      <ToastProvider>
        <AppShell>{children}</AppShell>
      </ToastProvider>
    </FocusModeProvider>
  );
}
