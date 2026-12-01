import type { ReactNode } from "react";

/**
 * The quiet full-screen frame shared by the owner entrance (/enter) and the
 * guest entrance (/s/<publicId>): Graphite 900, the "Journal." wordmark, one
 * centred column. Server component; no data, no links into the app.
 */
export function EntranceFrame({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col bg-graphite-900 text-graphite-50">
      <div className="flex flex-1 items-center justify-center px-[var(--gutter)] py-16">
        <div className="w-full max-w-sm">
          <p className="headline text-[2rem] leading-none tracking-[-0.04em] text-graphite-50" aria-label="Journal">
            Journal<span className="text-graphite-400">.</span>
          </p>
          <div className="mt-10">{children}</div>
        </div>
      </div>
      {footer ? <footer className="meta px-[var(--gutter)] pb-6 text-center text-graphite-500 normal-case tracking-normal">{footer}</footer> : null}
    </main>
  );
}

/** Subtle padlock; pulses while a code is being checked. */
export function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <rect x="4.75" y="10.75" width="14.5" height="9.5" rx="1.5" />
      <path d="M8 10.75V7.5a4 4 0 0 1 8 0v3.25" />
      <circle cx="12" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function EntranceHeading({ eyebrow, title, lead }: { eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode }) {
  return (
    <div>
      {eyebrow ? <p className="label text-graphite-400">{eyebrow}</p> : null}
      <h1 className="headline mt-3 text-2xl text-graphite-50">{title}</h1>
      {lead ? <p className="mt-2 text-sm leading-relaxed text-graphite-300">{lead}</p> : null}
    </div>
  );
}

/** The neutral page for unknown, expired and revoked share links: identical for all three. */
export function LinkUnavailable() {
  return (
    <EntranceFrame>
      <EntranceHeading title="This link is not available." lead="Ask the person who shared it for a new link." />
    </EntranceFrame>
  );
}
