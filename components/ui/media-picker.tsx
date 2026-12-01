"use client";

/* eslint-disable @next/next/no-img-element -- admin thumbnails are plain <img> for instant previews */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { listMediaAction } from "@/lib/media/actions";
import type { MediaItem } from "@/lib/media/service";
import { ACCEPTED_IMAGE_TYPES, uploadImage } from "@/lib/media/upload-client";
import { useToast } from "./toast";
import { Button, cx, Dialog, Input, Spinner } from "./ui";

/**
 * Media library picker used by the editor (cover, figures, galleries) and by
 * settings (portrait, default social image). Lets the editor search existing
 * images or upload new ones without leaving the dialog.
 */
export function MediaPickerDialog({
  open,
  onClose,
  onSelect,
  multiple = false,
  title = "Choose an image",
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (items: MediaItem[]) => void;
  multiple?: boolean;
  title?: string;
}) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<MediaItem[]>([]);
  const [loading, startLoading] = useTransition();
  const [uploading, setUploading] = useState<{ name: string; progress: number }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    (q: string, offset = 0) => {
      startLoading(async () => {
        const res = await listMediaAction({ query: q || undefined, offset, limit: 40 });
        if (!res.ok) {
          toast.show(res.error, "error");
          return;
        }
        setTotal(res.data.total);
        setItems((prev) => (offset ? [...prev, ...res.data.items] : res.data.items));
      });
    },
    [toast],
  );

  // Clear the selection each time the dialog opens (adjusting state during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSelected([]);
  }

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => load(query), query ? 250 : 0);
    return () => clearTimeout(t);
  }, [open, query, load]);

  async function handleFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!list.length) return;
    setUploading(list.map((f) => ({ name: f.name, progress: 0 })));
    const done: MediaItem[] = [];
    for (const [i, file] of list.entries()) {
      try {
        const item = await uploadImage(file, (p) =>
          setUploading((u) => u.map((x, j) => (j === i ? { ...x, progress: p } : x))),
        );
        done.push(item);
      } catch (err) {
        toast.show(`${file.name}: ${err instanceof Error ? err.message : "Upload failed"}`, "error");
      }
    }
    setUploading([]);
    if (done.length) {
      setItems((prev) => [...done.reverse(), ...prev]);
      setTotal((t) => t + done.length);
      setSelected((s) => (multiple ? [...s, ...done] : [done[done.length - 1]]));
      toast.show(done.length === 1 ? "Image uploaded" : `${done.length} images uploaded`, "success");
    }
  }

  function toggle(item: MediaItem) {
    setSelected((s) => {
      const has = s.some((x) => x.id === item.id);
      if (!multiple) return has ? [] : [item];
      return has ? s.filter((x) => x.id !== item.id) : [...s, item];
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="xl"
      footer={
        <>
          <span className="mr-auto self-center text-sm text-muted">
            {selected.length ? `${selected.length} selected` : multiple ? "Select one or more images" : "Select an image"}
          </span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!selected.length}
            onClick={() => {
              onSelect(selected);
              onClose();
            }}
          >
            {multiple ? "Insert selected" : "Use image"}
          </Button>
        </>
      }
    >
      <div
        className="space-y-4"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files);
        }}
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            type="search"
            placeholder="Search by filename, alt text or caption"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search media"
            data-autofocus
          />
          <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={uploading.length > 0}>
            Upload
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES}
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {uploading.length ? (
          <ul className="space-y-1.5 border border-rule-soft p-3">
            {uploading.map((u) => (
              <li key={u.name} className="flex items-center gap-3 text-sm">
                <Spinner />
                <span className="min-w-0 flex-1 truncate">{u.name}</span>
                <span className="meta tabular">{Math.round(u.progress * 100)}%</span>
              </li>
            ))}
          </ul>
        ) : null}

        {items.length === 0 && !loading ? (
          <div className="border border-dashed border-rule-soft px-6 py-14 text-center">
            <p className="headline text-xl">{query ? "No images match that search" : "Your media library is empty"}</p>
            <p className="mt-2 text-sm text-muted">Drop images here or use Upload. JPEG, PNG, WebP, AVIF or GIF up to 25 MB.</p>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
            {items.map((item) => {
              const isSelected = selected.some((s) => s.id === item.id);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => toggle(item)}
                    onDoubleClick={() => {
                      if (!multiple) {
                        onSelect([item]);
                        onClose();
                      }
                    }}
                    aria-pressed={isSelected}
                    className={cx(
                      "group block w-full text-left outline-offset-2",
                      isSelected ? "outline-2 outline-ink" : "",
                    )}
                  >
                    <span className="block aspect-[4/3] overflow-hidden bg-paper-2">
                      <img src={item.url} alt={item.alt} loading="lazy" className="size-full object-cover" />
                    </span>
                    <span className="mt-1.5 block truncate text-xs text-ink-2">{item.filename}</span>
                    <span className="meta block">
                      {item.width}×{item.height}
                      {item.alt ? "" : " · no alt"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {loading ? (
          <div className="flex justify-center py-4">
            <Spinner />
          </div>
        ) : items.length < total ? (
          <div className="flex justify-center">
            <Button variant="ghost" size="sm" onClick={() => load(query, items.length)}>
              Load more
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
