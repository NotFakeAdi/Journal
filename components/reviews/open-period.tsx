"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLiveIssues } from "@/components/ui/field-issues";
import { Button, Field, Input, Notice, Select } from "@/components/ui/ui";
import { openReviewAction } from "@/lib/journal/actions/reviews";
import { REVIEW_KINDS, REVIEW_SCOPES, type ReviewKind, type ReviewScope } from "@/lib/journal/constants";
import { checkReviewPeriodDate, type FieldIssue } from "@/lib/journal/writing-validation";
import { KIND_LABELS, SCOPE_LABELS, periodWord, reviewHref } from "./format";

/** Opens the review of the period containing `date` (creating it empty if needed), then navigates to it. */
function useOpenReview() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  function open(kind: ReviewKind, scope: ReviewScope, date: string) {
    setError(null);
    start(async () => {
      const res = await openReviewAction({ kind, scope, date });
      if (!res.ok) {
        setError({ field: res.field, message: res.error });
        return;
      }
      router.push(reviewHref(res.data.id));
    });
  }
  return { open, pending, error };
}

/** "Start" on a timeline row or a period-navigation link for a period that has no review yet. */
export function OpenPeriodButton({
  kind,
  scope,
  periodStart,
  children,
  variant = "secondary",
  size = "sm",
}: {
  kind: ReviewKind;
  scope: ReviewScope;
  periodStart: string;
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "link";
  size?: "sm" | "md";
}) {
  const { open, pending, error } = useOpenReview();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant={variant} size={size} loading={pending} onClick={() => open(kind, scope, periodStart)}>
        {children}
      </Button>
      {error ? (
        <span role="alert" className="text-[0.8125rem] text-danger">
          {error.message}
        </span>
      ) : null}
    </span>
  );
}

/** Pick any past week or month: any day inside it opens (or starts) its review. */
export function PeriodPicker({ kind, scope, today }: { kind: ReviewKind; scope: ReviewScope; today: string }) {
  const { open, pending, error } = useOpenReview();
  const [date, setDate] = useState(today);

  const clientIssue = checkReviewPeriodDate(kind, date, today);
  const issues: Partial<Record<"date", FieldIssue>> = {};
  if (clientIssue) issues.date = clientIssue;
  else if (error && (!error.field || error.field === "periodStart")) issues.date = { message: error.message };
  const live = useLiveIssues(issues);

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!live.submit()) return;
        if (date) open(kind, scope, date);
      }}
    >
      <Field
        label={`Any day in the ${periodWord(kind)}`}
        htmlFor="review-period-date"
        hint={!live.show("date") ? (kind === "weekly" ? "Weeks run Monday to Sunday." : "Calendar months.") : undefined}
        error={live.message("date", (v) => setDate(v))}
      >
        <Input id="review-period-date" type="date" value={date} max={today} required onChange={(e) => setDate(e.target.value)} {...live.inputProps("date")} />
      </Field>
      <Button type="submit" variant="secondary" size="sm" loading={pending}>
        Open {KIND_LABELS[kind].toLowerCase()} review
      </Button>
      {error && error.field && error.field !== "periodStart" ? <Notice tone="error">{error.message}</Notice> : null}
    </form>
  );
}

/** /reviews/new: choose kind, scope and period. */
export function NewReviewForm({ kind: initialKind, scope: initialScope, today, defaults }: { kind: ReviewKind; scope: ReviewScope; today: string; defaults: Record<ReviewKind, string> }) {
  const { open, pending, error } = useOpenReview();
  const [kind, setKind] = useState<ReviewKind>(initialKind);
  const [scope, setScope] = useState<ReviewScope>(initialScope);
  const [date, setDate] = useState(defaults[initialKind]);

  const clientIssue = checkReviewPeriodDate(kind, date, today);
  const issues: Partial<Record<"date", FieldIssue>> = {};
  if (clientIssue) issues.date = clientIssue;
  else if (error && (!error.field || error.field === "periodStart")) issues.date = { message: error.message };
  const live = useLiveIssues(issues);

  return (
    <form
      className="max-w-md space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!live.submit()) return;
        if (date) open(kind, scope, date);
      }}
    >
      <Field label="Review" htmlFor="new-review-kind">
        <Select
          id="new-review-kind"
          value={kind}
          onChange={(e) => {
            const next = e.target.value as ReviewKind;
            setKind(next);
            setDate(defaults[next]);
          }}
        >
          {REVIEW_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Scope" htmlFor="new-review-scope">
        <Select id="new-review-scope" value={scope} onChange={(e) => setScope(e.target.value as ReviewScope)}>
          {REVIEW_SCOPES.map((s) => (
            <option key={s} value={s}>
              {SCOPE_LABELS[s]}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label={`Any day in the ${periodWord(kind)}`}
        htmlFor="new-review-date"
        hint={
          !live.show("date")
            ? kind === "weekly"
              ? "Weeks run Monday to Sunday. On Saturday and Sunday the current week opens as provisional (week to date)."
              : "A month that has not ended opens as provisional (month to date)."
            : undefined
        }
        error={live.message("date", (v) => setDate(v))}
      >
        <Input id="new-review-date" type="date" value={date} max={today} required onChange={(e) => setDate(e.target.value)} {...live.inputProps("date")} />
      </Field>
      <Button type="submit" variant="primary" loading={pending}>
        Start review
      </Button>
      {error && error.field && error.field !== "periodStart" ? <Notice tone="error">{error.message}</Notice> : null}
    </form>
  );
}
