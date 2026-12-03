"use client";

import { useEffect, useRef, useState } from "react";
import { Notice } from "@/components/ui/ui";
import type { ShareActionResult } from "@/lib/share/actions";
import type { ShareView } from "@/lib/share/types";
import { GuestView } from "./guest-view";

type State = { status: "loading" } | { status: "ready"; view: ShareView | null } | { status: "error"; error: string };

/**
 * Live preview of the guest view. `load` runs the server projection (owner
 * only) with the chosen permissions; it is re-run, debounced, whenever `deps`
 * changes. What renders here is exactly what the guest page renders.
 */
export function SharePreview({ load, deps }: { load: () => Promise<ShareActionResult<ShareView | null>>; deps: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setState((s) => (s.status === "ready" ? s : { status: "loading" }));
      try {
        const result = await loadRef.current();
        if (cancelled) return;
        setState(result.ok ? { status: "ready", view: result.data } : { status: "error", error: result.error });
      } catch {
        if (!cancelled) setState({ status: "error", error: "The preview could not be loaded." });
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [deps]);

  return (
    <section aria-label="Guest preview" aria-live="polite" className="border border-rule-soft">
      <div className="flex items-center justify-between gap-3 border-b border-rule-soft bg-paper-2 px-4 py-2">
        <p className="label text-ink">Guest preview</p>
        <p className="meta normal-case tracking-normal text-muted">Exactly what the guest will see</p>
      </div>
      <div className="max-h-[70dvh] overflow-y-auto px-4 py-6 sm:px-6">
        {state.status === "loading" ? (
          <p className="text-sm text-muted">Building the preview…</p>
        ) : state.status === "error" ? (
          <Notice tone="error">{state.error}</Notice>
        ) : state.view ? (
          <div className="text-[0.9375rem] [&_h1]:text-3xl">
            <GuestView view={state.view} />
          </div>
        ) : (
          <p className="text-sm text-muted">Nothing to preview: that item no longer exists.</p>
        )}
      </div>
    </section>
  );
}
