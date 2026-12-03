"use client";

import { useId, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { Field, Notice } from "@/components/ui/ui";
import type { MediaArchiveResult } from "@/lib/journal/server/restore";

/**
 * The media archive: download every image file (streamed), or restore one.
 * Restoring writes only files whose image record exists here and whose bytes
 * match their hash; a file already in storage is never overwritten.
 */
export function MediaArchivePanel() {
  const toast = useToast();
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MediaArchiveResult | null>(null);

  async function upload(f: File) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/export/media-archive", { method: "POST", body: f, headers: { "Content-Type": "application/json" } });
      const json = (await res.json().catch(() => ({ ok: false, error: "The server's reply couldn't be read." }))) as { ok: true; result: MediaArchiveResult } | { ok: false; error: string };
      if (!json.ok) {
        setError(json.error);
        return;
      }
      setResult(json.result);
      toast.show(`${json.result.written} image file(s) restored`, "success");
    } catch {
      setError("The file couldn't be sent. Check your connection and try again.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-4">
      <a href="/export/media-archive" download className="inline-flex h-10 items-center border border-ink px-4 text-sm font-medium text-ink transition-colors hover:bg-ink hover:text-paper">
        Download media archive
      </a>
      <div className="space-y-3 border border-rule-soft p-5">
        <Field
          label="Restore a media archive"
          htmlFor={`${uid}-file`}
          hint="Restore the backup first, so each image has its record. Every file is checked against its hash; files already here are kept as they are."
        >
          <input
            id={`${uid}-file`}
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
            className="block text-sm"
          />
        </Field>
        {busy ? <p className="meta" role="status">Restoring files…</p> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {result ? (
          <div className="space-y-1 text-sm text-ink-2" role="status">
            <p>
              {result.written} file{result.written === 1 ? "" : "s"} written · {result.alreadyPresent} already present
              {result.keptExisting.length ? ` · ${result.keptExisting.length} kept (a different file is already here)` : ""}
            </p>
            {result.hashMismatch.length ? <p className="text-danger">{result.hashMismatch.length} file(s) failed the hash check and were not written.</p> : null}
            {result.noRecord.length ? <p className="text-muted">{result.noRecord.length} file(s) have no image record here; restore the backup first.</p> : null}
            {result.invalid.map((i) => (
              <p key={i.id} className="text-muted">
                {i.id}: {i.reason}
              </p>
            ))}
            {result.missingInArchive.length ? <p className="text-muted">{result.missingInArchive.length} image(s) were already missing when the archive was made.</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
