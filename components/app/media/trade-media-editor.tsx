"use client";

/* eslint-disable @next/next/no-img-element -- private /media/<id> thumbnails, served with an owner check, not via next/image */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Lightbox } from "@/components/motion/lightbox";
import { MediaPickerDialog } from "@/components/ui/media-picker";
import { useToast } from "@/components/ui/toast";
import { Button, cx, Input, Select } from "@/components/ui/ui";
import { MEDIA_KIND_LABELS, MEDIA_KINDS, type TradeMediaKind } from "@/lib/journal/constants";
import type { MediaItem } from "@/lib/media/service";
import { ACCEPTED_IMAGE_TYPES, uploadImage } from "@/lib/media/upload-client";

export type TradeMediaEntry = { mediaId: string; kind: TradeMediaKind; caption: string; position: number };
/** Live-validation props for one screenshot input (id, red/amber/green state, touch-on-type); see components/ui/field-issues. */
export type MediaFieldProps = { id?: string; "aria-invalid"?: true; "data-field-state"?: string; onBlur?: () => void; onInput?: () => void };

const ACCEPTED = new Set(ACCEPTED_IMAGE_TYPES.split(","));

/** Next screenshot kind in the before → entry → exit → post order, so a batch of uploads lands sensibly labelled. */
function nextKind(existing: TradeMediaEntry[]): TradeMediaKind {
  const order: TradeMediaKind[] = ["before", "entry", "exit", "post"];
  return order.find((k) => !existing.some((m) => m.kind === k)) ?? "other";
}

function renumber(list: TradeMediaEntry[]): TradeMediaEntry[] {
  return list.map((m, i) => ({ ...m, position: i }));
}

/**
 * Screenshots for a trade: drag-and-drop or paste to upload (also from the
 * library), then label each one (before / entry / exit / post / other),
 * caption, reorder (drag, or the arrow buttons), replace or remove. Click a
 * thumbnail for the full-screen viewer (←/→, Esc, swipe). Images are uploaded
 * privately and shown only through /media/<id> (MediaItem.url).
 */
export function TradeMediaEditor({
  value,
  onChange,
  mediaMap,
  onMediaLoaded,
  fieldProps,
  fieldMessage,
}: {
  value: TradeMediaEntry[];
  onChange: (next: TradeMediaEntry[]) => void;
  mediaMap: Record<string, MediaItem>;
  onMediaLoaded: (items: MediaItem[]) => void;
  /** Optional live validation: props for row i's kind/caption input… */
  fieldProps?: (index: number, field: "kind" | "caption") => MediaFieldProps;
  /** …and the message under it (what's wrong, with a one-click fix). */
  fieldMessage?: (index: number, field: "kind" | "caption") => ReactNode;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceIndex = useRef<number | null>(null);
  const [uploads, setUploads] = useState<{ key: string; name: string; progress: number }[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  // Latest list for async callbacks (uploads finish after renders).
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  const uploadFiles = useCallback(
    async (files: File[], replaceAt?: number) => {
      const images = files.filter((f) => ACCEPTED.has(f.type));
      if (files.length && !images.length) {
        toast.show("Use JPEG, PNG, WebP, AVIF or GIF images.", "error");
        return;
      }
      for (const file of images) {
        const key = `${file.name}-${Date.now()}-${Math.random()}`;
        setUploads((u) => [...u, { key, name: file.name || "Pasted image", progress: 0 }]);
        try {
          const item = await uploadImage(file, (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))));
          onMediaLoaded([item]);
          const current = valueRef.current;
          if (replaceAt !== undefined && current[replaceAt]) {
            onChange(current.map((m, i) => (i === replaceAt ? { ...m, mediaId: item.id } : m)));
            toast.show("Screenshot replaced", "success");
          } else if (current.some((m) => m.mediaId === item.id)) {
            toast.show("That image is already attached.", "info");
          } else {
            onChange(renumber([...current, { mediaId: item.id, kind: nextKind(current), caption: "", position: current.length }]));
          }
        } catch (err) {
          toast.show(err instanceof Error ? err.message : "Upload failed.", "error");
        } finally {
          setUploads((u) => u.filter((x) => x.key !== key));
        }
      }
    },
    [onChange, onMediaLoaded, toast],
  );

  // Paste an image anywhere on the page while the editor is mounted.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      void uploadFiles(files);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [uploadFiles]);

  function update(i: number, patch: Partial<TradeMediaEntry>) {
    onChange(value.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= value.length || from === to) return;
    const next = [...value];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(renumber(next));
  }

  const viewerImages = value.map((m) => ({
    src: mediaMap[m.mediaId]?.url ?? "",
    alt: [MEDIA_KIND_LABELS[m.kind], m.caption].filter(Boolean).join(" — "),
  }));

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          if (dragFrom !== null || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (dragFrom !== null) return;
          e.preventDefault();
          setDragOver(false);
          void uploadFiles([...e.dataTransfer.files]);
        }}
        className={cx(
          "flex flex-col items-center justify-center gap-2 border border-dashed px-4 py-6 text-center transition-colors",
          dragOver ? "border-ink bg-paper-2" : "border-rule-soft",
        )}
      >
        <p className="text-sm text-ink-2">Drop screenshots here, or paste one (Ctrl+V).</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>
            Choose files
          </Button>
          <LibraryButton
            onSelect={(items) => {
              onMediaLoaded(items);
              const current = valueRef.current;
              const fresh = items.filter((it) => !current.some((m) => m.mediaId === it.id));
              let acc = current;
              for (const it of fresh) acc = [...acc, { mediaId: it.id, kind: nextKind(acc), caption: "", position: acc.length }];
              onChange(renumber(acc));
            }}
          />
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES}
          multiple
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            void uploadFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <input
          ref={replaceRef}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES}
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const at = replaceIndex.current;
            const files = [...(e.target.files ?? [])].slice(0, 1);
            e.target.value = "";
            if (at !== null && files.length) void uploadFiles(files, at);
          }}
        />
      </div>

      {uploads.length ? (
        <ul className="space-y-1.5" aria-live="polite">
          {uploads.map((u) => (
            <li key={u.key} className="flex items-center gap-3 text-[0.8125rem] text-ink-2">
              <span className="min-w-0 flex-1 truncate">Uploading {u.name}</span>
              <span className="h-1 w-32 bg-paper-2" aria-hidden>
                <span className="block h-full bg-ink transition-[width]" style={{ width: `${Math.round(u.progress * 100)}%` }} />
              </span>
              <span className="w-10 text-right font-mono tabular">{Math.round(u.progress * 100)}%</span>
            </li>
          ))}
        </ul>
      ) : null}

      {value.length ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {value.map((m, i) => {
            const item = mediaMap[m.mediaId];
            return (
              <li
                key={m.mediaId}
                draggable
                onDragStart={(e) => {
                  setDragFrom(i);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (dragFrom === null) return;
                  e.preventDefault();
                }}
                onDrop={(e) => {
                  if (dragFrom === null) return;
                  e.preventDefault();
                  move(dragFrom, i);
                  setDragFrom(null);
                }}
                onDragEnd={() => setDragFrom(null)}
                className={cx("space-y-2 border border-rule-soft p-2", dragFrom === i && "opacity-50")}
              >
                <button
                  type="button"
                  onClick={() => setViewing(i)}
                  className="block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:outline-accent"
                  aria-label={`View ${MEDIA_KIND_LABELS[m.kind].toLowerCase()} screenshot`}
                >
                  {item ? (
                    <img src={item.url} alt={item.alt || m.caption || MEDIA_KIND_LABELS[m.kind]} className="aspect-[16/10] w-full bg-paper-2 object-cover" loading="lazy" />
                  ) : (
                    <span className="flex aspect-[16/10] w-full items-center justify-center bg-paper-2 text-[0.8125rem] text-muted">Image unavailable</span>
                  )}
                </button>
                <div className="grid grid-cols-[auto_1fr] items-center gap-2">
                  <span className="meta tabular">{i + 1}</span>
                  <Select {...fieldProps?.(i, "kind")} aria-label={`Screenshot ${i + 1} kind`} value={m.kind} onChange={(e) => update(i, { kind: e.target.value as TradeMediaKind })}>
                    {MEDIA_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {MEDIA_KIND_LABELS[k]}
                      </option>
                    ))}
                  </Select>
                </div>
                {fieldMessage?.(i, "kind") ? <div className="text-[0.75rem] leading-snug">{fieldMessage(i, "kind")}</div> : null}
                <Input
                  {...fieldProps?.(i, "caption")}
                  aria-label={`Screenshot ${i + 1} caption`}
                  placeholder="Caption"
                  maxLength={200}
                  value={m.caption}
                  onChange={(e) => update(i, { caption: e.target.value })}
                />
                {fieldMessage?.(i, "caption") ? <div className="text-[0.75rem] leading-snug">{fieldMessage(i, "caption")}</div> : null}
                {m.caption.length >= 180 ? <p className="text-right text-[0.75rem] tabular text-muted">{m.caption.length}/200</p> : null}
                <div className="flex flex-wrap justify-between gap-1">
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Move earlier">
                      ←
                    </Button>
                    <Button size="sm" variant="ghost" disabled={i === value.length - 1} onClick={() => move(i, i + 1)} aria-label="Move later">
                      →
                    </Button>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        replaceIndex.current = i;
                        replaceRef.current?.click();
                      }}
                    >
                      Replace
                    </Button>
                    <Button size="sm" variant="ghost" className="text-danger" onClick={() => onChange(renumber(value.filter((_, j) => j !== i)))}>
                      Remove
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : !uploads.length ? (
        <p className="text-[0.8125rem] text-muted">No screenshots yet. Label each one before, entry, exit or post-trade so the story reads in order.</p>
      ) : null}

      <Lightbox images={viewerImages} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
    </div>
  );
}

function LibraryButton({ onSelect }: { onSelect: (items: MediaItem[]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        From library
      </Button>
      <MediaPickerDialog open={open} onClose={() => setOpen(false)} multiple title="Add screenshots" onSelect={onSelect} />
    </>
  );
}
