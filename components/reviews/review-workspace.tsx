"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { Badge, Button, ConfirmDialog, Notice, buttonClass } from "@/components/ui/ui";
import { deleteReviewAction, markReviewCompleteAction, reopenReviewAction, saveReflectionAction } from "@/lib/journal/actions/reviews";
import type { PeriodStatus } from "@/lib/journal/reports";
import type { ReviewKind, ReviewScope } from "@/lib/journal/constants";
import { charCountInfo, checkReviewSection, completionUnavailableMessage, REVIEW_SECTION_LIMIT, type FieldIssue } from "@/lib/journal/writing-validation";
import { listHref } from "./format";

type SaveState = { kind: "idle" } | { kind: "dirty" } | { kind: "saving" } | { kind: "saved"; at: string } | { kind: "error"; message: string };

const AUTOSAVE_MS = 1200;

/**
 * The review page body: a toolbar (status, save, complete/reopen, focus,
 * export, delete), the computed report (passed in, read-only) and the
 * personal reflection — one column of auto-growing textareas that autosave
 * after a pause and on Save / Ctrl+S. Unsaved changes are guarded on
 * reload, tab close and in-app link clicks. Focus mode hides the report and
 * the app chrome (a full-screen writing surface; Esc leaves it).
 */
export function ReviewWorkspace({
  review,
  sections,
  periodStatus,
  canComplete,
  endsOn,
  report,
  share,
}: {
  review: { id: string; kind: ReviewKind; scope: ReviewScope; periodStart: string; reflection: Record<string, string>; completedAt: string | null; updatedAt: string };
  sections: readonly (readonly [string, string])[];
  periodStatus: PeriodStatus;
  canComplete: boolean;
  /** First day on which the review can be completed. */
  endsOn: string;
  report: ReactNode;
  share?: ReactNode;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(sections.map(([k]) => [k, review.reflection[k] ?? ""])));
  const saved = useRef<Record<string, string>>(values);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [focus, setFocus] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, startBusy] = useTransition();
  const [actionError, setActionError] = useState<string | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const valuesRef = useRef(values);

  const locked = review.completedAt !== null;
  const isDirty = useCallback(() => sections.some(([k]) => (valuesRef.current[k] ?? "") !== (saved.current[k] ?? "")), [sections]);

  const labels = Object.fromEntries(sections) as Record<string, string>;
  const sectionIssues: Partial<Record<string, FieldIssue>> = {};
  for (const [key, label] of sections) {
    const issue = checkReviewSection(values[key] ?? "", label);
    if (issue) sectionIssues[key] = issue;
  }
  const live = useLiveIssues(sectionIssues);

  const save = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) await inFlight.current;
    if (!isDirty()) return true;
    const snapshot = { ...valuesRef.current };
    setState({ kind: "saving" });
    const run = (async () => {
      const res = await saveReflectionAction({ kind: review.kind, scope: review.scope, periodStart: review.periodStart, reflection: snapshot });
      if (!res.ok) {
        setState({ kind: "error", message: res.error });
        return false;
      }
      saved.current = snapshot;
      const stillDirty = sections.some(([k]) => (valuesRef.current[k] ?? "") !== (snapshot[k] ?? ""));
      setState(stillDirty ? { kind: "dirty" } : { kind: "saved", at: res.data.savedAt });
      return true;
    })();
    inFlight.current = run;
    try {
      return await run;
    } finally {
      inFlight.current = null;
    }
  }, [isDirty, review.kind, review.scope, review.periodStart, sections]);

  function change(key: string, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
    setState({ kind: "dirty" });
  }

  // Keeps valuesRef (read by save()/isDirty() for the latest typed text without
  // re-creating those callbacks on every keystroke) in sync from an effect, never
  // from a value — such as the onApply passed to the live-validation helpers —
  // that could run during render.
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  // Autosaves a short pause after the last edit. Scheduled from an effect too, for the same reason.
  useEffect(() => {
    if (state.kind !== "dirty") return;
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [values, state.kind, save]);

  // Unsaved-change guard: reload/close, and in-app link clicks.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      if (!isDirty() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || a.getAttribute("target") === "_blank") return;
      if (!window.confirm("Your latest changes to this reflection are not saved yet. Leave anyway?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [isDirty]);

  // Ctrl/Cmd+S saves; Esc leaves focus mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!locked) void save();
      } else if (e.key === "Escape" && focus) {
        setFocus(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, locked, save]);

  useEffect(() => {
    if (!focus) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [focus]);

  function complete() {
    setActionError(null);
    // Reveals every over-limit section; doesn't block on its own (saving still runs the real check).
    live.submit();
    startBusy(async () => {
      if (!(await save())) return;
      const res = await markReviewCompleteAction(review.id);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      router.refresh();
    });
  }

  function reopen() {
    setActionError(null);
    startBusy(async () => {
      const res = await reopenReviewAction(review.id);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      router.refresh();
    });
  }

  function remove() {
    startBusy(async () => {
      const res = await deleteReviewAction(review.id);
      if (!res.ok) {
        setConfirmDelete(false);
        setActionError(res.error);
        return;
      }
      saved.current = valuesRef.current; // nothing left to guard
      router.push(listHref(review.kind, review.scope));
    });
  }

  const status = locked ? (
    <Badge tone="published">Complete</Badge>
  ) : periodStatus === "provisional" ? (
    <Badge tone="warning">Provisional</Badge>
  ) : (
    <Badge tone="neutral">Not complete</Badge>
  );

  const saveLine = (
    <span className="meta normal-case tracking-normal" aria-live="polite">
      {locked
        ? "Completed — reopen to edit"
        : state.kind === "saving"
          ? "Saving…"
          : state.kind === "dirty"
            ? "Unsaved changes"
            : state.kind === "saved"
              ? `Saved ${new Date(state.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
              : state.kind === "error"
                ? <span className="text-danger">Not saved: {state.message}</span>
                : `Last saved ${new Date(review.updatedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`}
    </span>
  );

  const editor = (
    <section aria-labelledby="reflection-title" className={focus ? "mx-auto max-w-[var(--measure)]" : ""}>
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-t border-ink pt-3">
        <h2 id="reflection-title" className="label text-ink">
          Personal reflection
        </h2>
        <div className="flex items-center gap-3">
          {saveLine}
          {state.kind === "error" ? (
            <Button size="sm" variant="secondary" onClick={() => void save()}>
              Retry
            </Button>
          ) : !locked ? (
            <Button size="sm" variant="primary" onClick={() => void save()} loading={state.kind === "saving"} disabled={state.kind === "idle" || state.kind === "saved"}>
              Save
            </Button>
          ) : null}
        </div>
      </div>
      <p className="mt-1 text-[0.8125rem] text-muted">Your own words. Saved automatically after a short pause, or with Save (Ctrl+S).</p>
      <div className="mt-6 space-y-7">
        {sections.map(([key, label]) => {
          const count = charCountInfo(values[key] ?? "", REVIEW_SECTION_LIMIT);
          return (
            <div key={key} className="space-y-2">
              <div className="flex items-baseline justify-between gap-4">
                <label htmlFor={`reflection-${key}`} className="block text-[0.9375rem] font-semibold text-ink">
                  {label}
                </label>
                {count ? <span className={`meta normal-case ${count.over > 0 ? "text-error" : "text-muted"}`}>{count.count.toLocaleString()} / {count.limit.toLocaleString()}</span> : null}
              </div>
              <GrowingTextarea id={`reflection-${key}`} value={values[key] ?? ""} readOnly={locked} onChange={(v) => change(key, v)} {...live.inputProps(key)} />
              {live.message(key, (v) => change(key, v))}
            </div>
          );
        })}
      </div>
      {!locked ? <ErrorSummary issues={live.visible} labels={labels} fieldId={(k) => `reflection-${k}`} /> : null}
    </section>
  );

  if (focus) {
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-paper" role="region" aria-label="Focus mode">
        <div className="sticky top-0 z-10 border-b border-rule-soft bg-paper">
          <div className="mx-auto flex max-w-[var(--measure)] items-center justify-between gap-3 px-4 py-3">
            <span className="label text-muted">Focus mode</span>
            <Button size="sm" variant="secondary" onClick={() => setFocus(false)}>
              Exit focus (Esc)
            </Button>
          </div>
        </div>
        <div className="px-4 py-8">{editor}</div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-2 border border-rule-soft px-4 py-3">
        {status}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => setFocus(true)} aria-pressed={focus}>
          Focus
        </Button>
        <Link href={`/reviews/${review.id}/print`} className={buttonClass("ghost", "sm")}>
          Export PDF
        </Link>
        {share}
        {locked ? (
          <Button size="sm" variant="secondary" onClick={reopen} loading={busy}>
            Reopen
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={complete}
            loading={busy}
            disabled={!canComplete}
            title={canComplete ? undefined : completionUnavailableMessage(endsOn)}
          >
            Mark complete
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(true)}>
          Delete
        </Button>
      </div>
      {!locked && !canComplete ? <Notice tone="warning">{completionUnavailableMessage(endsOn)}</Notice> : null}
      {actionError ? <Notice tone="error">{actionError}</Notice> : null}

      <section aria-labelledby="report-title" className="space-y-4">
        <div className="border-t border-ink pt-3">
          <h2 id="report-title" className="label text-ink">
            Performance report
          </h2>
          <p className="mt-1 text-[0.8125rem] text-muted">Computed from your trades every time this page loads. Read-only.</p>
        </div>
        {report}
      </section>

      {editor}

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        loading={busy}
        title="Delete this review?"
        description="The written reflection is removed. Trades and their figures are not affected. This cannot be undone."
        confirmLabel="Delete review"
      />
    </div>
  );
}

function GrowingTextarea({
  id,
  value,
  readOnly,
  onChange,
  onBlur,
  onInput,
  "aria-invalid": ariaInvalid,
  "data-field-state": fieldState,
}: {
  id: string;
  value: string;
  readOnly: boolean;
  onChange: (v: string) => void;
  onBlur?: () => void;
  onInput?: () => void;
  "aria-invalid"?: true;
  "data-field-state"?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight + 2, 72)}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      id={id}
      value={value}
      readOnly={readOnly}
      rows={2}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onInput={onInput}
      aria-invalid={ariaInvalid}
      data-field-state={fieldState}
      className="block w-full resize-none overflow-hidden border border-rule-soft bg-paper px-3 py-2.5 font-sans text-[0.9375rem] leading-relaxed text-ink transition-colors placeholder:text-muted/70 hover:border-muted focus:border-ink focus:outline-none read-only:bg-paper-2/40 motion-reduce:transition-none aria-invalid:border-danger"
    />
  );
}
