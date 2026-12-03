"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { Button, ConfirmDialog, Field, Input, Notice, cx } from "@/components/ui/ui";
import type { Resolution, RestoreMode, RestorePreview, RestoreResult } from "@/lib/journal/server/restore";

/**
 * Restore from a backup, into an empty journal or one with data:
 * choose the JSON file → validated preview (per table: new, exact duplicates,
 * conflicts; the media check) → choose a mode → restore in one transaction.
 * "Replace everything" first forces a download of the current journal and
 * the word REPLACE. The file goes to /export/restore (owner-only route).
 */

const MODES: { value: RestoreMode; title: string; note: string }[] = [
  { value: "add", title: "Add new records, skip duplicates", note: "Safe default. Exact duplicates are skipped and every conflict keeps your current version. Nothing here changes." },
  { value: "resolve", title: "Add new, and choose for each conflict", note: "Keep yours or take the backup's, per conflict or all at once." },
  { value: "replace", title: "Replace everything", note: "Wipes every journal table, then restores the backup. Image records are kept." },
];

const SHOWN_CONFLICTS = 200;

type Reply = { ok: true; preview?: RestorePreview; result?: RestoreResult } | { ok: false; error: string };

export function RestorePanel() {
  const router = useRouter();
  const toast = useToast();
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "restore" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [mode, setMode] = useState<RestoreMode>("add");
  const [bulk, setBulk] = useState<Resolution>("mine");
  const [choices, setChoices] = useState<Record<string, Resolution>>({});
  const [downloaded, setDownloaded] = useState(false);
  const [typed, setTyped] = useState("");

  async function send(kind: "preview" | "restore", f: File): Promise<Reply> {
    const form = new FormData();
    form.set("file", f);
    if (kind === "restore") form.set("options", JSON.stringify({ mode, bulk, resolutions: mode === "resolve" ? choices : undefined, confirm: mode === "replace" ? typed : undefined }));
    const res = await fetch(`/export/restore?mode=${kind}`, { method: "POST", body: form });
    return (await res.json().catch(() => ({ ok: false, error: "The server's reply couldn't be read." }))) as Reply;
  }

  async function choose(f: File) {
    reset(false);
    setFile(f);
    setBusy("preview");
    try {
      const json = await send("preview", f);
      if (!json.ok) setError(json.error);
      else setPreview(json.preview ?? null);
    } catch {
      setError("The file couldn't be sent. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function restore() {
    if (!file) return;
    setConfirming(false);
    setBusy("restore");
    setError(null);
    try {
      const json = await send("restore", file);
      if (!json.ok) {
        setError(json.error);
        toast.show(json.error, "error");
        return;
      }
      setResult(json.result ?? null);
      setPreview(null);
      toast.show("Backup restored", "success");
      router.refresh();
    } catch {
      setError("The restore couldn't be completed. Nothing was changed unless the page says otherwise; reload to check.");
    } finally {
      setBusy(null);
    }
  }

  function reset(clearInput = true) {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError(null);
    setMode("add");
    setBulk("mine");
    setChoices({});
    setDownloaded(false);
    setTyped("");
    if (clearInput && fileRef.current) fileRef.current.value = "";
  }

  if (result) return <ResultView result={result} onDone={() => reset()} />;

  const conflicts = preview?.conflicts ?? [];
  const canGo = !!preview && !busy && (mode !== "replace" || (downloaded && typed === "REPLACE"));

  return (
    <div className="space-y-4 border border-rule-soft p-5">
      <Field
        label="Backup file"
        htmlFor={`${uid}-file`}
        hint="The .json file from “Download complete JSON backup”. You'll see what it holds, and what it would change, before anything is restored."
      >
        <input
          id={`${uid}-file`}
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          disabled={!!busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void choose(f);
          }}
          className="block text-sm"
        />
      </Field>

      {busy === "preview" ? <p className="meta" role="status">Checking the file…</p> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      {preview ? (
        <div className="space-y-5">
          <p className="text-sm text-ink-2">
            Backup format {preview.version}
            {preview.exportedAt ? `, made ${new Date(preview.exportedAt).toLocaleString()}` : ""}. {preview.trades.forex} forex and {preview.trades.crypto} crypto trades
            {Object.keys(preview.trades.netByCurrency).length
              ? ` · net ${Object.entries(preview.trades.netByCurrency)
                  .map(([c, v]) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`)
                  .join(", ")}`
              : ""}
            . {preview.journalHasData ? "This journal already holds data; the backup is compared record by record." : "This journal is empty."}
          </p>
          {preview.migrations.map((m) => (
            <Notice key={m} tone="info">
              {m}
            </Notice>
          ))}

          <div className="overflow-x-auto">
            <table className="w-full max-w-2xl border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule-soft">
                  <th scope="col" className="label py-1.5 pr-4">Table</th>
                  <th scope="col" className="label py-1.5 pr-4 text-right">New</th>
                  <th scope="col" className="label py-1.5 pr-4 text-right">Duplicates</th>
                  <th scope="col" className="label py-1.5 text-right">Conflicts</th>
                </tr>
              </thead>
              <tbody>
                {preview.counts
                  .filter((c) => c.rows > 0)
                  .map((c) => (
                    <tr key={c.table} className="border-b border-rule-soft">
                      <td className="py-1.5 pr-4">{c.label}</td>
                      <td className="py-1.5 pr-4 text-right font-mono tabular">{c.new.toLocaleString("en-US")}</td>
                      <td className="py-1.5 pr-4 text-right font-mono tabular text-muted">{c.duplicate.toLocaleString("en-US")}</td>
                      <td className={cx("py-1.5 text-right font-mono tabular", c.conflict > 0 && "font-semibold")}>{c.conflict.toLocaleString("en-US")}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          <MediaSummary media={preview.media} />
          {preview.notes.length ? (
            <ul className="list-disc space-y-1 pl-5 text-[0.8125rem] text-muted">
              {preview.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
          {preview.ignored.length ? (
            <p className="meta normal-case">
              Ignored (not part of this version): {preview.ignored.slice(0, 8).join(", ")}
              {preview.ignored.length > 8 ? "…" : ""}
            </p>
          ) : null}

          <fieldset className="space-y-2">
            <legend className="label mb-2 text-ink">How to restore</legend>
            {MODES.map((m) => {
              const disabled = m.value === "resolve" && !conflicts.length;
              return (
                <label key={m.value} className={cx("flex cursor-pointer gap-3 border px-3 py-2.5", mode === m.value ? "border-ink" : "border-rule-soft", disabled && "cursor-not-allowed opacity-60")}>
                  <input type="radio" name={`${uid}-mode`} value={m.value} checked={mode === m.value} disabled={disabled} onChange={() => setMode(m.value)} className="mt-1 accent-ink" />
                  <span>
                    <span className="block text-sm font-medium text-ink">{m.title}</span>
                    <span className="block text-[0.8125rem] text-muted">{disabled ? "There are no conflicts to choose for." : m.note}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          {mode === "resolve" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-ink-2">{conflicts.length} conflict{conflicts.length === 1 ? "" : "s"}. For all:</span>
                <Button
                  size="sm"
                  variant={bulk === "mine" && !Object.keys(choices).length ? "primary" : "secondary"}
                  onClick={() => {
                    setBulk("mine");
                    setChoices({});
                  }}
                >
                  Keep mine
                </Button>
                <Button
                  size="sm"
                  variant={bulk === "theirs" && !Object.keys(choices).length ? "primary" : "secondary"}
                  onClick={() => {
                    setBulk("theirs");
                    setChoices({});
                  }}
                >
                  Take the backup&apos;s
                </Button>
              </div>
              <div className="max-h-96 overflow-auto border border-rule-soft">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="sticky top-0 bg-paper">
                    <tr className="border-b border-rule-soft">
                      <th scope="col" className="label px-3 py-1.5">Record</th>
                      <th scope="col" className="label px-3 py-1.5">Why</th>
                      <th scope="col" className="label px-3 py-1.5">Keep</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conflicts.slice(0, SHOWN_CONFLICTS).map((c) => {
                      const value = choices[c.key] ?? bulk;
                      return (
                        <tr key={c.key} className="border-b border-rule-soft align-top">
                          <td className="px-3 py-2">
                            <span className="meta mr-1.5 normal-case">{c.label}</span>
                            <span className="text-ink">{c.backup}</span>
                            {c.existing !== c.backup ? <span className="block text-[0.8125rem] text-muted">Yours: {c.existing}</span> : null}
                          </td>
                          <td className="px-3 py-2 text-[0.8125rem] text-muted">{c.reason}</td>
                          <td className="px-3 py-2">
                            <select
                              aria-label={`Keep which version of ${c.label.toLowerCase()} ${c.backup}`}
                              value={value}
                              onChange={(e) => setChoices((s) => ({ ...s, [c.key]: e.target.value as Resolution }))}
                              className="border border-rule-soft bg-paper px-2 py-1 text-sm"
                            >
                              <option value="mine">Mine</option>
                              <option value="theirs">Backup&apos;s</option>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {conflicts.length > SHOWN_CONFLICTS ? <p className="meta normal-case">The first {SHOWN_CONFLICTS} are listed; the rest follow the choice for all.</p> : null}
            </div>
          ) : null}

          {mode === "replace" ? (
            <div className="space-y-3 border border-danger p-4">
              <p className="text-sm text-ink">Replacing wipes accounts, trades (including Recently deleted), journals, reviews, transactions, settings and every other journal table before restoring. It can&apos;t be undone except from a backup.</p>
              <ol className="list-decimal space-y-3 pl-5 text-sm">
                <li>
                  <a
                    href="/export/backup?includeDeleted=1"
                    download
                    onClick={() => setDownloaded(true)}
                    className="inline-flex h-9 items-center border border-ink px-3 font-medium text-ink transition-colors hover:bg-ink hover:text-paper"
                  >
                    Download a backup of the current journal
                  </a>
                  {downloaded ? <span className="meta ml-2 normal-case">Downloaded</span> : null}
                </li>
                <li>
                  <Field label="Type REPLACE to confirm" htmlFor={`${uid}-confirm`}>
                    <Input id={`${uid}-confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" disabled={!downloaded} className="max-w-xs" />
                  </Field>
                </li>
              </ol>
            </div>
          ) : null}

          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => reset()} disabled={!!busy}>
              Cancel
            </Button>
            <Button
              variant={mode === "replace" ? "danger" : "primary"}
              onClick={() => (mode === "replace" ? void restore() : setConfirming(true))}
              disabled={!canGo}
              loading={busy === "restore"}
            >
              {mode === "replace" ? "Replace everything" : "Restore this backup"}
            </Button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void restore()}
        tone="primary"
        title="Restore this backup?"
        description={
          mode === "resolve"
            ? "New records are added; each conflict gets the version you chose. Everything happens in one step: if anything fails, nothing changes."
            : "New records are added; duplicates and conflicts leave your journal as it is. Everything happens in one step: if anything fails, nothing changes."
        }
        confirmLabel="Restore"
        loading={busy === "restore"}
      />
    </div>
  );
}

function MediaSummary({ media }: { media: RestorePreview["media"] }) {
  if (!media.total) return null;
  return (
    <div className="space-y-1 text-[0.8125rem] text-ink-2">
      <p>
        Images: {media.total} record{media.total === 1 ? "" : "s"} · {media.ok} file{media.ok === 1 ? "" : "s"} verified
        {media.unverified ? ` · ${media.unverified} present but not hash-checked` : ""}
        {media.metadataOnly.length ? ` · ${media.metadataOnly.length} metadata only` : ""}
        {media.mismatched.length ? ` · ${media.mismatched.length} hash mismatch` : ""}
      </p>
      {media.metadataOnly.length ? <p className="text-muted">Metadata only: {media.metadataOnly.slice(0, 5).map((m) => m.filename).join(", ")}{media.metadataOnly.length > 5 ? "…" : ""}. Restore the media archive below to bring their files back.</p> : null}
      {media.mismatched.length ? <p className="text-muted">Hash mismatch: {media.mismatched.slice(0, 5).map((m) => m.filename).join(", ")}{media.mismatched.length > 5 ? "…" : ""}.</p> : null}
    </div>
  );
}

function ResultView({ result, onDone }: { result: RestoreResult; onDone: () => void }) {
  const tables = new Set([...Object.keys(result.inserted), ...Object.keys(result.updated), ...Object.keys(result.skippedDuplicates), ...Object.keys(result.keptMine), ...Object.keys(result.wiped)]);
  const n = (t: Partial<Record<string, number>>, k: string) => (t[k] ?? 0).toLocaleString("en-US");
  const sum = (t: Partial<Record<string, number>>) => Object.values(t).reduce<number>((s, x) => s + (x ?? 0), 0);
  return (
    <div className="space-y-3 border border-rule-soft p-5" role="status">
      <p className="headline text-xl">Restore complete</p>
      <p className="text-sm text-ink-2">
        {sum(result.inserted).toLocaleString("en-US")} records added, {sum(result.updated).toLocaleString("en-US")} replaced with the backup&apos;s version, {sum(result.skippedDuplicates).toLocaleString("en-US")} duplicates skipped,{" "}
        {sum(result.keptMine).toLocaleString("en-US")} conflicts kept as yours{result.mode === "replace" ? `, after wiping ${sum(result.wiped).toLocaleString("en-US")} records` : ""}.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full max-w-2xl border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-rule-soft">
              <th scope="col" className="label py-1.5 pr-4">Table</th>
              <th scope="col" className="label py-1.5 pr-4 text-right">Added</th>
              <th scope="col" className="label py-1.5 pr-4 text-right">Replaced</th>
              <th scope="col" className="label py-1.5 pr-4 text-right">Duplicates</th>
              <th scope="col" className="label py-1.5 text-right">Kept yours</th>
            </tr>
          </thead>
          <tbody>
            {[...tables].map((k) => (
              <tr key={k} className="border-b border-rule-soft">
                <td className="py-1.5 pr-4">{result.labels[k as keyof RestoreResult["labels"]] ?? k}</td>
                <td className="py-1.5 pr-4 text-right font-mono tabular">{n(result.inserted, k)}</td>
                <td className="py-1.5 pr-4 text-right font-mono tabular">{n(result.updated, k)}</td>
                <td className="py-1.5 pr-4 text-right font-mono tabular text-muted">{n(result.skippedDuplicates, k)}</td>
                <td className="py-1.5 text-right font-mono tabular text-muted">{n(result.keptMine, k)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.notes.length ? (
        <ul className="list-disc space-y-1 pl-5 text-[0.8125rem] text-muted">
          {result.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
      <Button variant="secondary" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
