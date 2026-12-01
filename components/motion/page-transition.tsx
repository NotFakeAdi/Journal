"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useReducedMotion } from "./reduced-motion";

/**
 * A subtle fade/translate when route content changes. Keyed directly on
 * `pathname` — changing the `key` is what remounts the div and restarts the
 * CSS keyframe below; no state/effect needed to "copy" the pathname.
 * Skipped entirely under reduced motion.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const reduced = useReducedMotion();

  if (reduced) return <>{children}</>;

  return (
    <div key={pathname} className="animate-[journal-page-in_0.22s_cubic-bezier(0.2,0.7,0.1,1)_both]">
      {children}
    </div>
  );
}
