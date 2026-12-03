"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/components/ui/format";
import { useReducedMotion } from "./reduced-motion";

const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Shared dialog behaviour for `AnimatedModal`/`Drawer`, both plain
 * `motion.div`s (not a native `<dialog>`, which would give this for free):
 * Esc closes; Tab/Shift+Tab cycles focus within `ref`'s container instead
 * of escaping it into the (not `inert`) rest of the page; focus moves into
 * the container on open; and whatever had focus before gets it back on
 * close. `components/command/command-palette.tsx` and
 * `components/shell/mobile-nav.tsx` used to each do this locally around
 * these two components — it lives here once now so every caller gets it.
 */
function useDialogFocus(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const focusables = () => (ref.current ? Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) : []);
    (focusables()[0] ?? ref.current)?.focus();

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open, onClose, ref]);
}

/**
 * Animated wrapper around `components/ui/ui.tsx`'s `<Dialog>`. `<Dialog>`
 * already gives correctness (focus trap, Escape, native backdrop) via
 * `<dialog>`; this just fades/scales its entrance with `AnimatePresence` for
 * the cases that want motion instead of the dialog's instant open. Kept
 * separate from `Dialog` itself so pages that don't need motion aren't
 * forced into a client boundary.
 */
export function AnimatedModal({
  open,
  onClose,
  children,
  labelledBy,
  describedBy,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  labelledBy?: string;
  describedBy?: string;
}) {
  const reduced = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  useDialogFocus(containerRef, open, onClose);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          ref={containerRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={labelledBy}
          aria-describedby={describedBy}
          tabIndex={-1}
          className="fixed inset-0 z-[90] flex items-center justify-center p-4"
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.16 }}
        >
          <motion.div
            onClick={onClose}
            aria-hidden
            className="absolute inset-0 bg-ink/40 backdrop-blur-[1px]"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          />
          <motion.div
            className="relative z-10 w-full max-w-xl border border-ink bg-paper"
            initial={reduced ? false : { opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.99 }}
            transition={{ duration: reduced ? 0 : 0.18, ease: [0.2, 0.7, 0.1, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

/**
 * A panel that slides in from an edge (mobile bottom-sheet nav, side
 * filters). transform-only animation so it stays smooth off the main
 * thread; `AnimatePresence` handles the exit frame that plain CSS
 * `display:none` would skip.
 */
export function Drawer({
  open,
  onClose,
  children,
  side = "bottom",
  title,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  side?: "bottom" | "left" | "right";
  title?: string;
}) {
  const reduced = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(panelRef, open, onClose);

  if (typeof document === "undefined") return null;

  const offscreen = { bottom: { y: "100%" }, left: { x: "-100%" }, right: { x: "100%" } }[side];
  const sidePosition = { bottom: "inset-x-0 bottom-0", left: "inset-y-0 left-0", right: "inset-y-0 right-0" }[side];
  const sideSize = side === "bottom" ? "max-h-[85dvh] border-t" : "h-full w-[min(22rem,88vw)] border-r";

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div className="fixed inset-0 z-[90]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.16 }}>
          <div className="absolute inset-0 bg-ink/40" onClick={onClose} aria-hidden />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            className={cn("absolute flex flex-col overflow-y-auto border-ink bg-paper", sidePosition, sideSize)}
            initial={reduced ? false : offscreen}
            animate={{ x: 0, y: 0 }}
            exit={reduced ? { opacity: 0 } : offscreen}
            transition={{ type: "spring", stiffness: 420, damping: 38 }}
          >
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
