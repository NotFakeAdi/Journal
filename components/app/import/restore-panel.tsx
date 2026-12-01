"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { Button, ConfirmDialog, Field, Notice } from "@/components/ui/ui";
import type { RestorePreview, RestoreResult } from "@/lib/journal/server/restore";

/**
 * Restore from a backup: choose the JSON file → validated preview (counts,
 * whether this journal is empty, notes) → confirm → one-transaction restore.
 * The file goes to /export/restore (owner-only route handler).
 */
export function RestorePanel() {
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "restore" | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function send(mode: "preview" | "restore", f: File) {
    const res = await fetch(`/export/restore?mode=${mode}`, { method: "POST", body: f, headers: { "Content-Type": "application/json" } });
    const json = (await res.json().catch(() => ({ ok: false, error: "The server's reply couldn't be read." }))) as
      | { ok: true; preview?: RestorePreview; result?: RestoreResult }
      | { ok: false; error: string };
    return json;
  }

  async function choose(f: File) {
    setFile(f);
    setPreview(null);
    setResult(null);
    setError(null);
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

  function reset() {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  if (result) {
    const rows = Object.values(result.inserted).reduce((s, n) => s + (n ?? 0), 0);
    return (
      <div className="space-y-3 border border-rule-soft p-5">
        <p className="headline text-xl">Restore complete</p>
        <p className="text-sm text-ink-2">
          {rows.toLocaleString("en-US")} records restored, including {result.inserted.tjTrades ?? 0} trades and {result.inserted.tjAccounts ?? 0} accounts.
        </p>
        {result.notes.length ? (
          <ul className="list-disc space-y-1 pl-5 text-[0.8125rem] text-muted">
            {result.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
        <Button variant="secondary" onClick={reset}>
          Done
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 border border-rule-soft p-5">
      <Field
        label="Backup file"
        hint="The .json file from “Complete JSON backup”. Restoring needs an empty journal (no accounts, trades, transactions, daily journals or reviews); it never overwrites or deletes anything."
      >
        <input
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

      {busy === "preview" ? <p className="meta">Checking the file…</p> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      {preview ? (
        <div className="space-y-4">
          <p className="text-sm text-ink-2">
            Backup format {preview.version}
            {preview.exportedAt ? `, made ${new Date(preview.exportedAt).toLocaleString()}` : ""}. {preview.trades.forex} forex and {preview.trades.crypto} crypto trades
            {Object.keys(preview.trades.netByCurrency).length
              ? ` · net ${Object.entries(preview.trades.netByCurrency)
                  .map(([c, v]) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`)
                  .join(", ")}`
              : ""}
            .
          </p>
          <div className="overflow-x-auto">
            <table className="w-full max-w-xl border-collapse text-left text-sm">
              <tbody>
                {preview.counts
                  .filter((c) => c.rows > 0)
                  .map((c) => (
                    <tr key={c.table} className="border-b border-rule-soft">
                      <td className="py-1.5 pr-4">{c.label}</td>
                      <td className="py-1.5 text-right font-mono tabular">{c.rows.toLocaleString("en-US")}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {preview.blockers.map((b) => (
            <Notice key={b} tone="warning">
              {b}
            </Notice>
          ))}
          {preview.notes.length ? (
            <ul className="list-disc space-y-1 pl-5 text-[0.8125rem] text-muted">
              {preview.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
          {preview.ignored.length ? <p className="meta normal-case">Ignored (not part of this version): {preview.ignored.slice(0, 8).join(", ")}{preview.ignored.length > 8 ? "…" : ""}</p> : null}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={reset} disabled={!!busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setConfirming(true)} disabled={!preview.canRestore} loading={busy === "restore"}>
              Restore this backup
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
        description="Everything in the file is added to this journal in one step, keeping its ids and links. If anything fails, nothing is added."
        confirmLabel="Restore"
        loading={busy === "restore"}
      />
    </div>
  );
}
