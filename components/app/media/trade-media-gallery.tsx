"use client";

/* eslint-disable @next/next/no-img-element -- private /media/<id> thumbnails, served with an owner/share check */
import { useState } from "react";
import { Lightbox } from "@/components/motion/lightbox";
import { MEDIA_KIND_LABELS, type TradeMediaKind } from "@/lib/journal/constants";

export type GalleryImage = { id: string; url: string; kind: string; caption: string; alt?: string };

/** Read-only screenshot strip for a trade, in saved order; opens the full-screen viewer (←/→, Esc, swipe). */
export function TradeMediaGallery({ images }: { images: GalleryImage[] }) {
  const [viewing, setViewing] = useState<number | null>(null);
  if (!images.length) return <p className="text-sm text-muted">No screenshots.</p>;
  const label = (k: string) => MEDIA_KIND_LABELS[k as TradeMediaKind] ?? k;
  return (
    <>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {images.map((img, i) => (
          <li key={img.id}>
            <figure className="space-y-1.5">
              <button
                type="button"
                onClick={() => setViewing(i)}
                className="block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:outline-accent"
                aria-label={`View ${label(img.kind).toLowerCase()} screenshot`}
              >
                <img src={img.url} alt={img.alt || img.caption || label(img.kind)} loading="lazy" className="aspect-[16/10] w-full border border-rule-soft bg-paper-2 object-cover" />
              </button>
              <figcaption className="text-[0.8125rem]">
                <span className="label mr-2">{label(img.kind)}</span>
                <span className="text-ink-2">{img.caption}</span>
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
      <Lightbox
        images={images.map((img) => ({ src: img.url, alt: [label(img.kind), img.caption].filter(Boolean).join(" — ") }))}
        index={viewing}
        onIndexChange={setViewing}
        onClose={() => setViewing(null)}
      />
    </>
  );
}
