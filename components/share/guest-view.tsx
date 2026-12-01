import type { ReactNode } from "react";
import { formatDateKey } from "@/components/journal/format";
import { DISCLAIMER } from "@/lib/journal/constants";
import type { ShareView } from "@/lib/share/types";
import { SharedReportView } from "./report-view";
import { SharedReviewView } from "./review-view";
import { SharedTradeView } from "./trade-view";

/**
 * The guest page shell: no app navigation, no links into the owner app, just
 * the wordmark, the shared resource and a way to end the guest session.
 */
export function GuestFrame({ children, expiresAt, leave }: { children: ReactNode; expiresAt: Date | null; leave: ReactNode }) {
  return (
    <div className="min-h-dvh bg-paper text-ink">
      <header className="border-b border-rule-soft">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-[var(--gutter)] py-4">
          <p className="headline text-xl leading-none tracking-[-0.04em]" aria-label="Journal">
            Journal<span className="text-muted">.</span>
          </p>
          <div className="flex items-center gap-4">
            <span className="meta hidden normal-case tracking-normal text-muted sm:inline">Shared with you · read-only</span>
            {leave}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-[var(--gutter)] py-10 md:py-14">{children}</main>
      <footer className="mx-auto max-w-5xl border-t border-rule-soft px-[var(--gutter)] py-6">
        <p className="text-[0.8125rem] leading-relaxed text-muted">{DISCLAIMER}</p>
        <p className="meta mt-2 normal-case tracking-normal text-muted">
          {expiresAt ? `This link expires on ${formatDateKey(expiresAt.toISOString())}.` : "This link stays open until it is revoked."}
        </p>
      </footer>
    </div>
  );
}

export function GuestView({ view }: { view: ShareView }) {
  switch (view.kind) {
    case "trade":
      return <SharedTradeView title={view.title} trade={view.trade} notes={view.notes} media={view.media} />;
    case "review":
      return <SharedReviewView view={view} />;
    case "report":
      return <SharedReportView view={view} />;
  }
}
