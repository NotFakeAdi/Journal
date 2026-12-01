"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "./reduced-motion";

export type LightboxImage = { src: string; alt: string };

/**
 * Full-screen image viewer. Keyboard ←/→ changes image, Esc closes; focus
 * moves to the dialog on open and is trapped inside it (Tab cycles between
 * the two controls) and restored to the opener on close. Touch: swipe
 * left/right to change image; pinch pans/zooms via native CSS
 * `touch-action: pinch-zoom` (no custom gesture math).
 */
export function Lightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: LightboxImage[];
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<Element | null>(null);
  const touchStart = useRef<number | null>(null);
  const open = index !== null;
  const current = open ? images[index] : null;

  useEffect(() => {
    if (open) {
      openerRef.current = document.activeElement;
      dialogRef.current?.focus();
    } else if (openerRef.current instanceof HTMLElement) {
      openerRef.current.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") onIndexChange(Math.min(images.length - 1, (index ?? 0) + 1));
      else if (e.key === "ArrowLeft") onIndexChange(Math.max(0, (index ?? 0) - 1));
      else if (e.key === "Tab") {
        // Trap focus between the two interactive elements inside the dialog.
        const focusables = dialogRef.current?.querySelectorAll<HTMLElement>("button");
        if (!focusables?.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, index, images.length, onClose, onIndexChange]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && current ? (
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={current.alt || "Image viewer"}
          tabIndex={-1}
          className="fixed inset-0 z-[100] flex flex-col bg-paper/98"
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.18 }}
        >
          <div className="flex items-center justify-between px-4 py-3">
            <span className="meta tabular">
              {index! + 1} / {images.length}
            </span>
            <button type="button" onClick={onClose} className="label p-2 text-muted hover:text-ink" aria-label="Close">
              Close
            </button>
          </div>
          <div
            className="relative flex flex-1 items-center justify-center overflow-auto px-4 pb-16"
            style={{ touchAction: "pinch-zoom" }}
            onTouchStart={(e) => {
              touchStart.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStart.current === null) return;
              const dx = (e.changedTouches[0]?.clientX ?? touchStart.current) - touchStart.current;
              touchStart.current = null;
              if (Math.abs(dx) > 48) onIndexChange(dx < 0 ? Math.min(images.length - 1, index! + 1) : Math.max(0, index! - 1));
            }}
          >
            {/* Keyed by index so tap-to-zoom resets to fit-to-screen on every new image, with no effect needed. */}
            <ZoomableImage key={index} image={current} />
          </div>
          {images.length > 1 ? (
            <>
              <button
                type="button"
                onClick={() => onIndexChange(Math.max(0, index! - 1))}
                disabled={index === 0}
                aria-label="Previous image"
                className="absolute left-2 top-1/2 -translate-y-1/2 border border-rule-soft bg-paper p-2 text-ink disabled:opacity-30"
              >
                ←
              </button>
              <button
                type="button"
                onClick={() => onIndexChange(Math.min(images.length - 1, index! + 1))}
                disabled={index === images.length - 1}
                aria-label="Next image"
                className="absolute right-2 top-1/2 -translate-y-1/2 border border-rule-soft bg-paper p-2 text-ink disabled:opacity-30"
              >
                →
              </button>
            </>
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

/** Tap to toggle fit-to-screen vs. full size. Its own local state, reset for free whenever the Lightbox remounts it with a new `key`. */
function ZoomableImage({ image }: { image: LightboxImage }) {
  const [zoomed, setZoomed] = useState(false);
  return (
    /* eslint-disable-next-line @next/next/no-img-element -- full-bleed viewer image, not routed through next/image */
    <img
      src={image.src}
      alt={image.alt}
      onClick={() => setZoomed((z) => !z)}
      className={zoomed ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain"}
    />
  );
}
