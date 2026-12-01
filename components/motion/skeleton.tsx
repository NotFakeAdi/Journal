"use client";

import { cn } from "@/components/ui/format";

/**
 * A shimmering loading block — like `components/ui/skeletons.tsx`'s `<Bone>`
 * but with a moving highlight instead of a plain pulse, for places that want
 * a livelier placeholder (media thumbnails, the command palette's live
 * results). A pure CSS `background-position` keyframe; disabled under
 * `prefers-reduced-motion` by the global rule in app/globals.css, which also
 * covers this animation's `animation-duration`.
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("relative overflow-hidden bg-paper-2", className)}
      style={{
        backgroundImage: "linear-gradient(100deg, transparent 30%, var(--rule-soft) 45%, transparent 60%)",
        backgroundSize: "200% 100%",
        animation: "journal-shimmer 1.6s ease-in-out infinite",
      }}
      aria-hidden
    />
  );
}
