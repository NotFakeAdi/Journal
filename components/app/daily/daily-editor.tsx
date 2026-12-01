"use client";

/* eslint-disable @next/next/no-img-element -- plain thumbnails for instant previews, matching MediaPickerDialog's own convention */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { formatNumber } from "@/components/ui/format";
import { MediaPickerDialog } from "@/components/ui/media-picker";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, ConfirmDialog, Field, Select, Textarea } from "@/components/ui/ui";
import { deleteDailyJournalAction, saveDailyJournalAction } from "@/lib/journal/actions/daily";
import { PLAN_FOLLOWED } from "@/lib/journal/constants";
import type { DailyEditorData } from "@/lib/journal/server/daily";
import type { MediaItem } from "@/lib/media/service";

const AUTOSAVE_DELAY_MS = 1500;

type Fields = {
  marketOutlook: string;
  preMarketPlan: string;
  htfBias: string;
  keyLevels: string;
  liquidityObjectives: string;
  expectedSetups: string;
  ruleCompliance: string;
  psychology: string;
  mistakes: string;
  lessons: string;
  reflection: string;
};

function fieldsFrom(j: DailyEditorData["journal"]): Fields {
  return {
    marketOutlook: j?.marketOutlook ?? "",
    preMarketPlan: j?.preMarketPlan ?? "",
    htfBias: j?.htfBias ?? "",
    keyLevels: j?.keyLevels ?? "",
    liquidityObjectives: j?.liquidityObjectives ?? "",
    expectedSetups: j?.expectedSetups ?? "",
    ruleCompliance: j?.ruleCompliance ?? "",
    psychology: j?.psychology ?? "",
    mistakes: j?.mistakes ?? "",
    lessons: j?.lessons ?? "",
    reflection: j?.reflection ?? "",
  };
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A textarea that grows with its content instead of scrolling internally. */
function AutoTextarea({
  value,
  onChange,
  rows = 3,
  placeholder,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  id?: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <Textarea
      id={id}
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      rows={rows}
      placeholder={placeholder}
      className="resize-none overflow-hidden"
    />
  );
}

/** A collapsible group of fields, open by default. */
function Phase({ title, hint, open = true, children }: { title: string; hint?: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="group border border-rule-soft" open={open}>
      <summary className="label flex cursor-pointer items-center justify-between gap-2 bg-paper-2 px-4 py-3 text-ink">
        <span>{title}</span>
        <span className="text-[0.6875rem] font-normal normal-case text-muted transition-transform group-open:rotate-180">▾</span>
      </summary>
      <div className="space-y-5 p-4">
        {hint ? <p className="text-[0.8125rem] text-muted">{hint}</p> : null}
        {children}
      </div>
    </details>
  );
}

export function DailyEditor({ assetClass, date, data, media }: { assetClass: "forex" | "crypto"; date: string; data: DailyEditorData; media: MediaItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const j = data.journal;

  const [fields, setFields] = useState<Fields>(() => fieldsFrom(j));
  const [mediaIds, setMediaIds] = useState<string[]>(j?.media ?? []);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>(media);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [saving, startSaving] = useTransition();
  const [deleting, startDeleting] = useTransition();
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(j ? new Date(j.updatedAt) : null);
  const [dirty, setDirty] = useState(false);

  // Reset local state when the day or asset class changes (navigating via prev/next/day picker).
  const loadedKey = useRef(`${assetClass}:${date}`);
  useEffect(() => {
    const key = `${assetClass}:${date}`;
    if (loadedKey.current === key) return;
    loadedKey.current = key;
    setFields(fieldsFrom(j));
    setMediaIds(j?.media ?? []);
    setMediaItems(media);
    setLastSavedAt(j ? new Date(j.updatedAt) : null);
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by loadedKey.current above
  }, [assetClass, date]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const doSave = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      const res = await saveDailyJournalAction({
        assetClass,
        journalDate: date,
        ...fields,
        ruleCompliance: (fields.ruleCompliance || null) as (typeof PLAN_FOLLOWED)[number] | null,
        media: mediaIds,
      });
      if (!res.ok) {
        toast.show(res.error, "error");
        return false;
      }
      setDirty(false);
      setLastSavedAt(new Date());
      if (!opts.silent) toast.show("Daily journal saved", "success");
      return true;
    },
    [assetClass, date, fields, mediaIds, toast],
  );

  function set<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((f) => ({ ...f, [key]: value }));
    setDirty(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      startSaving(async () => { await doSave({ silent: true }); });
    }, AUTOSAVE_DELAY_MS);
  }

  function saveNow() {
    if (timerRef.current) clearTimeout(timerRef.current);
    startSaving(async () => { await doSave(); });
  }

  // Warn on tab close/reload while there is unsaved input.
  useEffect(() => {
    function handler(e: BeforeUnloadEvent) {
      if (!dirty) return;
      e.preventDefault();
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  // Flush any pending autosave before navigating away to another day/asset class.
  function navigate(href: string) {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (dirty) {
      startSaving(async () => {
        await doSave({ silent: true });
        router.push(href);
      });
    } else {
      router.push(href);
    }
  }

  function remove() {
    if (!j) return;
    startDeleting(async () => {
      const res = await deleteDailyJournalAction(j.id);
      setConfirmDelete(false);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Daily journal deleted", "success");
      router.push("/daily");
    });
  }

  const otherAssetClass = assetClass === "forex" ? "crypto" : "forex";
  const currencies = Object.entries(data.netByCurrency);

  return (
    <div className={focusMode ? "fixed inset-0 z-40 overflow-y-auto bg-paper p-4 sm:p-8" : undefined}>
      <div className={focusMode ? "mx-auto max-w-3xl space-y-8" : "space-y-8"}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule-soft pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => navigate(`/daily/${assetClass}/${shiftDate(date, -1)}`)} aria-label="Previous day">
              ← Prev
            </Button>
            <input
              type="date"
              value={date}
              onChange={(e) => e.target.value && navigate(`/daily/${assetClass}/${e.target.value}`)}
              className="h-9 border border-rule-soft bg-paper px-2 text-sm text-ink focus:border-ink focus:outline-none"
              aria-label="Jump to date"
            />
            <Button variant="ghost" size="sm" onClick={() => navigate(`/daily/${assetClass}/${shiftDate(date, 1)}`)} aria-label="Next day">
              Next →
            </Button>
            <span className="meta mx-1">·</span>
            <Button variant="ghost" size="sm" onClick={() => navigate(`/daily/${otherAssetClass}/${date}`)}>
              Switch to {otherAssetClass === "forex" ? "Forex" : "Crypto"}
            </Button>
          </div>
          <div className="flex items-center gap-3">
            <span className="meta normal-case text-muted">
              {saving ? "Saving…" : dirty ? "Unsaved changes" : lastSavedAt ? `Saved ${lastSavedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Not saved yet"}
            </span>
            <Button variant="ghost" size="sm" onClick={() => setFocusMode((f) => !f)}>
              {focusMode ? "Exit focus mode" : "Focus mode"}
            </Button>
          </div>
        </div>

        <div className="border border-rule-soft p-4">
          <p className="label">Trades this day</p>
          {data.trades.length ? (
            <>
              <ul className="mt-3 divide-y divide-rule-soft">
                {data.trades.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                    <div className="flex items-center gap-2">
                      <Badge tone={t.direction === "long" ? "success" : "neutral"}>{t.direction}</Badge>
                      <Link href={`/${assetClass}/trades/${t.id}`} className="hover:underline hover:underline-offset-4">
                        {t.instrument}
                      </Link>
                    </div>
                    <span className={`font-mono tabular ${t.net === null ? "text-muted" : t.net >= 0 ? "text-success" : "text-danger"}`}>
                      {t.net === null ? "open" : `${formatNumber(t.net)} ${t.currency}`}
                      {t.r !== null ? <span className="ml-2 text-xs text-ink-2">{t.r}R</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="meta mt-3">
                Day net {currencies.length ? currencies.map(([c, n]) => `${n >= 0 ? "+" : ""}${formatNumber(n)} ${c}`).join(", ") : "—"} · {data.wins}W /{" "}
                {data.losses}L / {data.breakevens}BE · Avg R {data.r ?? "—"}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">No trades recorded for this day.</p>
          )}
        </div>

        <Phase title="Before the session" hint="Outlook, plan and what you expect — fill this in before you start trading.">
          <div className="grid gap-5 lg:grid-cols-2">
            <Field label="Market outlook">
              <AutoTextarea value={fields.marketOutlook} onChange={(v) => set("marketOutlook", v)} rows={3} />
            </Field>
            <Field label="Pre-market plan">
              <AutoTextarea value={fields.preMarketPlan} onChange={(v) => set("preMarketPlan", v)} rows={3} />
            </Field>
            <Field label="HTF bias" hint="Higher-timeframe directional bias.">
              <AutoTextarea value={fields.htfBias} onChange={(v) => set("htfBias", v)} rows={2} />
            </Field>
            <Field label="Key levels">
              <AutoTextarea value={fields.keyLevels} onChange={(v) => set("keyLevels", v)} rows={2} />
            </Field>
            <Field label="Liquidity objectives" hint="Where you expect price to be drawn to.">
              <AutoTextarea value={fields.liquidityObjectives} onChange={(v) => set("liquidityObjectives", v)} rows={2} />
            </Field>
            <Field label="Expected setups">
              <AutoTextarea value={fields.expectedSetups} onChange={(v) => set("expectedSetups", v)} rows={2} />
            </Field>
          </div>
        </Phase>

        <Phase title="After the session" hint="Compliance, psychology and reflection — fill this in once you're done trading.">
          <Field label="Rule compliance">
            <Select value={fields.ruleCompliance} onChange={(e) => set("ruleCompliance", e.target.value)} className="max-w-xs">
              <option value="">Not recorded</option>
              {PLAN_FOLLOWED.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-5 lg:grid-cols-2">
            <Field label="Psychological condition">
              <AutoTextarea value={fields.psychology} onChange={(v) => set("psychology", v)} rows={3} />
            </Field>
            <Field label="Mistakes">
              <AutoTextarea value={fields.mistakes} onChange={(v) => set("mistakes", v)} rows={3} />
            </Field>
            <Field label="Lessons">
              <AutoTextarea value={fields.lessons} onChange={(v) => set("lessons", v)} rows={3} />
            </Field>
            <Field label="End-of-day reflection">
              <AutoTextarea value={fields.reflection} onChange={(v) => set("reflection", v)} rows={3} />
            </Field>
          </div>
        </Phase>

        <Field label="Screenshots" aside={<Button variant="ghost" size="sm" onClick={() => setPickerOpen(true)}>Add image</Button>}>
          {mediaItems.length ? (
            <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
              {mediaItems.map((m) => (
                <li key={m.id} className="relative">
                  <img src={m.url} alt={m.alt} className="aspect-[4/3] w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => {
                      setMediaIds((ids) => ids.filter((id) => id !== m.id));
                      setMediaItems((items) => items.filter((it) => it.id !== m.id));
                      setDirty(true);
                      if (timerRef.current) clearTimeout(timerRef.current);
                      timerRef.current = setTimeout(() => startSaving(async () => { await doSave({ silent: true }); }), AUTOSAVE_DELAY_MS);
                    }}
                    className="absolute right-1 top-1 bg-paper px-1.5 text-xs text-danger"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No screenshots yet.</p>
          )}
        </Field>
        <MediaPickerDialog
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          multiple
          onSelect={(items) => {
            setMediaItems((prev) => [...prev, ...items.filter((it) => !mediaIds.includes(it.id))]);
            setMediaIds((ids) => {
              const next = [...new Set([...ids, ...items.map((i) => i.id)])];
              return next;
            });
            setDirty(true);
            if (timerRef.current) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => startSaving(async () => { await doSave({ silent: true }); }), AUTOSAVE_DELAY_MS);
          }}
        />

        <div className="flex items-center justify-between border-t border-rule-soft pt-5">
          <Button variant="primary" onClick={saveNow} loading={saving}>
            Save
          </Button>
          {j ? (
            <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)}>
              Delete entry
            </Button>
          ) : null}
        </div>

        <ConfirmDialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          onConfirm={remove}
          loading={deleting}
          title="Delete this daily journal entry?"
          description="This only removes the journal entry; trades for this day are not affected. This cannot be undone."
        />
      </div>
    </div>
  );
}
