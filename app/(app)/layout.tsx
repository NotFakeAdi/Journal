import { Suspense } from "react";

/**
 * Owner application shell (placeholder — replaced by the Graphite app shell).
 * Every page still authorises itself with requireOwnerPage().
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <main className="mx-auto max-w-7xl px-[var(--gutter)] py-8">
        <Suspense>{children}</Suspense>
      </main>
    </div>
  );
}
