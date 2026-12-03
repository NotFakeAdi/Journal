"use client";

/* eslint-disable @next/next/no-img-element -- plain thumbnails for instant previews, matching MediaPickerDialog's own convention */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { WaveBars } from "@/components/motion";
import { formatMoney } from "@/components/ui/format";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { useFocusMode, useFocusModeStatus } from "@/components/ui/focus-mode";
import { MediaPickerDialog } from "@/components/ui/media-picker";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, ConfirmDialog, Field, Select, Textarea } from "@/components/ui/ui";
import { deleteDailyJournalAction, saveDailyJournalAction } from "@/lib/journal/actions/daily";
import { PLAN_FOLLOWED } from "@/lib/journal/constants";
import type { DailyEditorData } from "@/lib/journal/server/daily";
import {
  charCountInfo,
  checkImageSize,
  DAILY_FIELD_LABELS,
  DAILY_TEXT_LIMITS,
  validateDailyJournal,
  type DailyFieldKey,
  type DailyTextKey,
  type FieldIssue,
} from "@/lib/journal/writing-validation";
import { uploadImage } from "@/lib/media/upload-client";
import type { MediaItem } from "@/lib/media/service";

const AUTOSAVE_DELAY_MS = 1500;
type ScreenshotKey = "screenshots";
type DailyIssueKey = DailyFieldKey | ScreenshotKey;
const DAILY_SUMMARY_LABELS: Record<DailyIssueKey, string> = { ...DAILY_FIELD_LABELS, screenshots: "Screenshots" };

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

/** A textarea that grows with its content instead of scrolling internally. Extra props (from live validation) are merged onto the element. */
function AutoTextarea({
  value,
  onChange,
  rows = 3,
  placeholder,
  id,
  onBlur,
  onInput,
  "aria-invalid": ariaInvalid,
  "data-field-state": fieldState,
}: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  id?: string;
  onBlur?: () => void;
  onInput?: () => void;
  "aria-invalid"?: true;
  "data-field-state"?: string;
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
      onBlur={onBlur}
      onInput={onInput}
      aria-invalid={ariaInvalid}
      data-field-state={fieldState}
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

export function DailyEditor({ assetClass, date, data, media, today }: { assetClass: "forex" | "crypto"; date: string; data: DailyEditorData; media: MediaItem[]; today: string }) {
  const router = useRouter();
  const toast = useToast();
  const j = data.journal;
  const formId = useId();
  const id = (key: DailyIssueKey) => `${formId}-${key}`;

  const [fields, setFields] = useState<Fields>(() => fieldsFrom(j));
  const [mediaIds, setMediaIds] = useState<string[]>(j?.media ?? []);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>(media);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const focusMode = useFocusMode();
  const [saving, startSaving] = useTransition();
  const [deleting, startDeleting] = useTransition();
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(j ? new Date(j.updatedAt) : null);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [imageIssue, setImageIssue] = useState<FieldIssue | null>(null);
  const [uploadingScreenshot, setUploadingScreenshot] = useState(false);

  const dailyIssues = validateDailyJournal({ ...fields, journalDate: date }, today);
  const issues: Partial<Record<DailyIssueKey, FieldIssue>> = imageIssue ? { ...dailyIssues, screenshots: imageIssue } : dailyIssues;
  const live = useLiveIssues(issues);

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
    setSaveError(null);
    setImageIssue(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by loadedKey.current above
  }, [assetClass, date]);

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
        setSaveError(res.error);
        toast.show(res.error, "error");
        return false;
      }
      setSaveError(null);
      setDirty(false);
      setLastSavedAt(new Date());
      if (!opts.silent) toast.show("Daily journal saved", "success");
      return true;
    },
    [assetClass, date, fields, mediaIds, toast],
  );

  // Autosaves a short pause after the last edit to fields or screenshots. Scheduled here
  // (an effect, not a ref read from inside a value handed to the live-validation helpers)
  // so the debounce timer is only ever touched from an effect, never from render.
  useEffect(() => {
    if (!dirty || saving) return;
    const t = setTimeout(() => {
      startSaving(async () => { await doSave({ silent: true }); });
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- doSave already depends on fields/mediaIds
  }, [fields, mediaIds, dirty, saving]);

  function set<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((f) => ({ ...f, [key]: value }));
    setDirty(true);
    setSaveError(null);
  }

  function saveNow() {
    // Reveals every issue; doesn't block on a warning (e.g. a future-dated entry).
    if (!live.submit()) return;
    startSaving(async () => { await doSave(); });
  }

  /** Drop or paste straight onto the Screenshots field: checked for size before upload, the error (if any) shown on the field itself, not only as a toast. */
  async function addScreenshots(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!list.length) return;
    const tooBig = list.map((f) => checkImageSize(f.name, f.size)).find((i) => i !== null);
    if (tooBig) {
      setImageIssue(tooBig);
      live.touch("screenshots");
      return;
    }
    setImageIssue(null);
    setUploadingScreenshot(true);
    const done: MediaItem[] = [];
    let lastError: string | null = null;
    for (const file of list) {
      try {
        done.push(await uploadImage(file));
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Upload failed.";
      }
    }
    setUploadingScreenshot(false);
    if (done.length) {
      setMediaItems((prev) => [...done.reverse(), ...prev]);
      setMediaIds((ids) => [...new Set([...ids, ...done.map((i) => i.id)])]);
      setDirty(true);
    }
    if (lastError) {
      setImageIssue({ message: lastError });
      live.touch("screenshots");
    }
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

  /** A textarea Field wired to live validation: red/amber border, the issue (with a one-click trim) and a character count once it's close to the limit. */
  function textField(key: DailyTextKey, label: string, rows: number, hint?: string) {
    const value = fields[key];
    const limit = DAILY_TEXT_LIMITS[key];
    const count = charCountInfo(value, limit);
    return (
      <Field
        label={label}
        htmlFor={id(key)}
        hint={!count ? hint : undefined}
        aside={count ? <span className={count.over > 0 ? "text-error" : "text-muted"}>{count.count.toLocaleString()} / {limit.toLocaleString()}</span> : undefined}
        error={live.message(key, (v) => set(key, v))}
      >
        <AutoTextarea id={id(key)} value={value} onChange={(v) => set(key, v)} rows={rows} {...live.inputProps(key)} />
      </Field>
    );
  }

  const statusNode = (
    <span className="meta normal-case text-muted" aria-live="polite">
      {saving ? (
        "Saving…"
      ) : saveError ? (
        <span className="text-danger">Not saved: {saveError}</span>
      ) : dirty ? (
        "Unsaved changes"
      ) : lastSavedAt ? (
        `Saved ${lastSavedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      ) : (
        "Not saved yet"
      )}
    </span>
  );
  // Keeps the save status visible inside the focus-mode chrome (rendered by
  // AppShell) instead of this editor drawing its own overlay — see
  // components/ui/focus-mode.tsx.
  useFocusModeStatus(statusNode);

  return (
    <div className="space-y-8">
      {!focusMode.active ? (
        <div className="space-y-2 border-b border-rule-soft pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => navigate(`/daily/${assetClass}/${shiftDate(date, -1)}`)} aria-label="Previous day">
                ← Prev
              </Button>
              <input
                id={id("journalDate")}
                type="date"
                value={date}
                {...live.inputProps("journalDate")}
                onChange={(e) => e.target.value && navigate(`/daily/${assetClass}/${e.target.value}`)}
                className="h-9 border border-rule-soft bg-paper px-2 text-sm text-ink focus:border-ink aria-invalid:border-danger"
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
              {statusNode}
              {saveError ? (
                <Button variant="secondary" size="sm" onClick={saveNow} loading={saving}>
                  Retry
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={focusMode.enter}>
                Focus mode
              </Button>
            </div>
          </div>
          {live.show("journalDate") ? <div className="text-[0.8125rem]">{live.message("journalDate", (v) => navigate(`/daily/${assetClass}/${v}`))}</div> : null}
        </div>
      ) : null}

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
                      {t.net === null ? "open" : `${formatMoney(t.net)} ${t.currency}`}
                      {t.r !== null ? <span className="ml-2 text-xs text-ink-2">{t.r}R</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="meta mt-3">
                Day net {currencies.length ? currencies.map(([c, n]) => `${n >= 0 ? "+" : ""}${formatMoney(n)} ${c}`).join(", ") : "—"} · {data.wins}W /{" "}
                {data.losses}L / {data.breakevens}BE · Avg R {data.r ?? "—"}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">No trades recorded for this day.</p>
          )}
        </div>

        <Phase title="Before the session" hint="Outlook, plan and what you expect — fill this in before you start trading.">
          <div className="grid gap-5 lg:grid-cols-2">
            {textField("marketOutlook", "Market outlook", 3)}
            {textField("preMarketPlan", "Pre-market plan", 3)}
            {textField("htfBias", "HTF bias", 2, "Higher-timeframe directional bias.")}
            {textField("keyLevels", "Key levels", 2)}
            {textField("liquidityObjectives", "Liquidity objectives", 2, "Where you expect price to be drawn to.")}
            {textField("expectedSetups", "Expected setups", 2)}
          </div>
        </Phase>

        <Phase title="After the session" hint="Compliance, psychology and reflection — fill this in once you're done trading.">
          <Field label="Rule compliance" htmlFor={id("ruleCompliance")} error={live.message("ruleCompliance", (v) => set("ruleCompliance", v))}>
            <Select id={id("ruleCompliance")} value={fields.ruleCompliance} onChange={(e) => set("ruleCompliance", e.target.value)} className="max-w-xs" {...live.inputProps("ruleCompliance")}>
              <option value="">Not recorded</option>
              {PLAN_FOLLOWED.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-5 lg:grid-cols-2">
            {textField("psychology", "Psychological condition", 3)}
            {textField("mistakes", "Mistakes", 3)}
            {textField("lessons", "Lessons", 3)}
            {textField("reflection", "End-of-day reflection", 3)}
          </div>
        </Phase>

        <Field
          label="Screenshots"
          htmlFor={id("screenshots")}
          hint={!live.show("screenshots") ? "Drop images here, or use Add image. JPEG, PNG, WebP, AVIF or GIF, up to 4 MB." : undefined}
          error={live.message("screenshots")}
          aside={
            <Button variant="ghost" size="sm" onClick={() => setPickerOpen(true)}>
              Add image
            </Button>
          }
        >
          <div
            id={id("screenshots")}
            tabIndex={-1}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files?.length) void addScreenshots(e.dataTransfer.files);
            }}
            className="rounded-none"
          >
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
                      }}
                      className="absolute right-1 top-1 bg-paper px-1.5 text-xs text-danger"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="border border-dashed border-rule-soft px-4 py-6 text-center text-sm text-muted">No screenshots yet. Drop an image here, or use Add image.</p>
            )}
            {uploadingScreenshot ? (
              <div className="mt-2 flex items-center gap-2 text-muted">
                <WaveBars />
                <span className="meta normal-case tracking-normal">Uploading…</span>
              </div>
            ) : null}
          </div>
        </Field>
        <MediaPickerDialog
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          multiple
          onSelect={(items) => {
            setImageIssue(null);
            setMediaItems((prev) => [...prev, ...items.filter((it) => !mediaIds.includes(it.id))]);
            setMediaIds((ids) => {
              const next = [...new Set([...ids, ...items.map((i) => i.id)])];
              return next;
            });
            setDirty(true);
          }}
        />

        <ErrorSummary issues={live.visible} labels={DAILY_SUMMARY_LABELS} fieldId={id} />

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
  );
}
