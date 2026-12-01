import { cn } from "./format";

/** Loading placeholders. Quiet paper-2 blocks; the pulse is disabled under reduced motion by globals.css. */

export function Bone({ className }: { className?: string }) {
  return <div className={cn("animate-pulse bg-paper-2", className)} />;
}

export function HeaderSkeleton({ withActions = true }: { withActions?: boolean }) {
  return (
    <div className="flex flex-col gap-4 border-b border-ink pb-5 md:flex-row md:items-end md:justify-between" aria-hidden>
      <div className="space-y-3">
        <Bone className="h-2.5 w-20" />
        <Bone className="h-9 w-56 md:h-10" />
        <Bone className="h-3 w-72 max-w-full" />
      </div>
      {withActions ? <Bone className="h-10 w-36" /> : null}
    </div>
  );
}

export function StatStripSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-px border-y border-ink sm:grid-cols-3 xl:grid-cols-5" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="space-y-3 px-4 py-5 md:px-5">
          <Bone className="h-2.5 w-20" />
          <Bone className="h-11 w-24" />
          <Bone className="h-2.5 w-28" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 8, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="border-t border-ink" aria-hidden>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-6 border-b border-rule-soft py-4">
          <Bone className="h-4 flex-[3]" />
          {Array.from({ length: cols - 1 }, (_, c) => (
            <Bone key={c} className="hidden h-3 flex-1 md:block" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="space-y-2">
          <Bone className="aspect-[4/3] w-full" />
          <Bone className="h-3 w-3/4" />
          <Bone className="h-2.5 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function PanelSkeleton({ className, lines = 5 }: { className?: string; lines?: number }) {
  return (
    <div className={cn("border-t border-ink pt-4", className)} aria-hidden>
      <Bone className="h-2.5 w-24" />
      <div className="mt-5 space-y-4">
        {Array.from({ length: lines }, (_, i) => (
          <Bone key={i} className="h-3.5" />
        ))}
      </div>
    </div>
  );
}

/** Announces loading to assistive tech once per boundary. */
export function LoadingAnnouncement({ label = "Loading" }: { label?: string }) {
  return (
    <p className="sr-only" role="status">
      {label}…
    </p>
  );
}
