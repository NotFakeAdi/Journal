"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { createPortal } from "react-dom";
import { deleteTradeAction, restoreDeletedTradeAction } from "@/lib/journal/actions/trades";
import { useToast } from "@/components/ui/toast";

/**
 * Undo for trade deletes. Deleting moves a trade to Recently deleted; this
 * bar offers "Undo" for UNDO_MS (15 s, paused while hovered or focused). The
 * pending undo lives in a module-level store, so it survives the client
 * navigation from a trade's page back to /trades. After the bar is gone the
 * trade can still be restored from /trades/deleted.
 */

export const UNDO_MS = 15_000;

type Pending = { id: string; label: string; at: number };

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => pending;
const serverSnapshot = () => null;

function setPending(next: Pending | null) {
  pending = next;
  emit();
}

/** Delete a trade (soft) and offer Undo. Returns true when the delete went through. */
export function useDeleteTradeWithUndo() {
  const toast = useToast();
  return useCallback(
    async (id: string, label: string): Promise<boolean> => {
      const res = await deleteTradeAction(id);
      if (!res.ok) {
        toast.show(res.error, "error");
        return false;
      }
      setPending({ id, label: res.data.label || label, at: Date.now() });
      return true;
    },
    [toast],
  );
}

/** The Undo bar. Render it once on any page that can delete a trade. */
export function UndoDeleteBar() {
  const current = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  if (!current || typeof document === "undefined") return null;
  // A new pending undo (new key) starts a fresh window.
  return createPortal(<Bar key={`${current.id}:${current.at}`} current={current} />, document.body);
}

function Bar({ current }: { current: Pending }) {
  const router = useRouter();
  const toast = useToast();
  const [restoring, start] = useTransition();
  const [paused, setPaused] = useState(false);
  // At least 10 s remain even when the bar appears after a navigation.
  const remaining = useRef<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(() => Math.ceil(UNDO_MS / 1000));

  useEffect(() => {
    if (paused || restoring) return;
    if (remaining.current === null) remaining.current = Math.max(10_000, UNDO_MS - (Date.now() - current.at));
    let last = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      remaining.current = (remaining.current ?? 0) - (now - last);
      last = now;
      if (remaining.current <= 0) {
        if (pending?.id === current.id) setPending(null);
      } else setSecondsLeft(Math.ceil(remaining.current / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [current, paused, restoring]);

  function undo() {
    start(async () => {
      const res = await restoreDeletedTradeAction(current.id);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      setPending(null);
      toast.show(`Restored ${res.data.label}`, "success");
      router.refresh();
    });
  }

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="fixed bottom-4 left-4 z-[101] flex w-[min(28rem,calc(100%-2rem))] flex-wrap items-center gap-x-4 gap-y-2 border border-ink bg-ink px-4 py-3 text-sm text-paper"
    >
      <span className="min-w-0 flex-1">
        Deleted {current.label}.{" "}
        <Link href="/trades/deleted" className="underline underline-offset-2">
          Recently deleted
        </Link>
      </span>
      <span className="font-mono text-[0.75rem] tabular opacity-70" aria-hidden>
        {secondsLeft}s
      </span>
      <button
        type="button"
        onClick={undo}
        disabled={restoring}
        className="border border-paper px-3 py-1 text-[0.8125rem] font-medium transition-colors hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper disabled:opacity-60"
      >
        {restoring ? "Restoring…" : "Undo"}
      </button>
      <button
        type="button"
        onClick={() => setPending(null)}
        aria-label="Dismiss"
        className="px-1 text-paper/70 hover:text-paper focus-visible:outline-2 focus-visible:outline-paper"
      >
        ×
      </button>
    </div>
  );
}
