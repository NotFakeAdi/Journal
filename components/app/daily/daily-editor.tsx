"use client";

/* eslint-disable @next/next/no-img-element -- plain thumbnails for instant previews, matching MediaPickerDialog's own convention */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { formatNumber } from "@/components/ui/format";
import { MediaPickerDialog } from "@/components/ui/media-picker";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, ConfirmDialog, Field, Select, Textarea } from "@/components/ui/ui";
import { deleteDailyJournalAction, saveDailyJournalAction } from "@/lib/journal/actions/daily";
import { JOURNAL_PUBLICATIONS, PLAN_FOLLOWED } from "@/lib/journal/constants";
import type { DailyEditorData } from "@/lib/journal/server/daily";
import type { MediaItem } from "@/lib/media/service";

export function DailyEditor({ assetClass, date, data, media }: { assetClass: "forex" | "crypto"; date: string; data: DailyEditorData; media: MediaItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const j = data.journal;
  const [fields, setFields] = useState({
    marketOutlook: j?.marketOutlook ?? "",
    preMarketPlan: j?.preMarketPlan ?? "",
    keyLevels: j?.keyLevels ?? "",
    expectedSetups: j?.expectedSetups ?? "",
    ruleCompliance: j?.ruleCompliance ?? "",
    psychology: j?.psychology ?? "",
    mistakes: j?.mistakes ?? "",
    lessons: j?.lessons ?? "",
    reflection: j?.reflection ?? "",
    publication: j?.publication ?? "draft",
  });
  const [mediaIds, setMediaIds] = useState<string[]>(j?.media ?? []);
  const [mediaItems, setMediaItems] = useState<MediaItem[]>(media);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, startSaving] = useTransition();
  const [deleting, startDeleting] = useTransition();

  function set<K extends keyof typeof fields>(key: K, value: (typeof fields)[K]) {
    setFields((f) => ({ ...f, [key]: value }));
  }

  function save() {
    startSaving(async () => {
      const res = await saveDailyJournalAction({
        assetClass,
        journalDate: date,
        ...fields,
        ruleCompliance: (fields.ruleCompliance || null) as (typeof PLAN_FOLLOWED)[number] | null,
        publication: fields.publication as (typeof JOURNAL_PUBLICATIONS)[number],
        media: mediaIds,
      });
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Daily journal saved", "success");
      router.refresh();
    });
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

  return (
    <div className="space-y-8">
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
                  </span>
                </li>
              ))}
            </ul>
            <p className="meta mt-3">
              Day net {formatNumber(data.net)} · {data.wins}W / {data.losses}L / {data.breakevens}BE · Avg R {data.r ?? "—"}
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">No trades recorded for this day.</p>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Field label="Market outlook">
          <Textarea value={fields.marketOutlook} onChange={(e) => set("marketOutlook", e.target.value)} rows={4} />
        </Field>
        <Field label="Pre-market plan">
          <Textarea value={fields.preMarketPlan} onChange={(e) => set("preMarketPlan", e.target.value)} rows={4} />
        </Field>
        <Field label="Key levels">
          <Textarea value={fields.keyLevels} onChange={(e) => set("keyLevels", e.target.value)} rows={3} />
        </Field>
        <Field label="Expected setups">
          <Textarea value={fields.expectedSetups} onChange={(e) => set("expectedSetups", e.target.value)} rows={3} />
        </Field>
      </div>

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

      <div className="grid gap-6 lg:grid-cols-2">
        <Field label="Psychological state">
          <Textarea value={fields.psychology} onChange={(e) => set("psychology", e.target.value)} rows={4} />
        </Field>
        <Field label="Mistakes">
          <Textarea value={fields.mistakes} onChange={(e) => set("mistakes", e.target.value)} rows={4} />
        </Field>
        <Field label="Lessons">
          <Textarea value={fields.lessons} onChange={(e) => set("lessons", e.target.value)} rows={4} />
        </Field>
        <Field label="End-of-day reflection">
          <Textarea value={fields.reflection} onChange={(e) => set("reflection", e.target.value)} rows={4} />
        </Field>
      </div>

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
          setMediaIds((ids) => [...new Set([...ids, ...items.map((i) => i.id)])]);
        }}
      />

      <Field label="Publication">
        <Select value={fields.publication} onChange={(e) => set("publication", e.target.value)} className="max-w-xs">
          {JOURNAL_PUBLICATIONS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </Select>
      </Field>

      <div className="flex items-center justify-between border-t border-rule-soft pt-5">
        <Button variant="primary" onClick={save} loading={saving}>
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
        description="This only removes the journal entry; trades for this day are not affected."
      />
    </div>
  );
}
