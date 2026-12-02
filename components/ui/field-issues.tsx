"use client";

import { useCallback, useMemo, useState } from "react";
import type { FieldIssue } from "@/lib/journal/account-validation";

/**
 * Shared live form validation, used by every form in the journal:
 *
 *   const live = useLiveIssues(validate(values));            // recomputed every render
 *   <Input id=… {...live.inputProps("price")} … />            // red / amber / green border
 *   <Field error={live.message("price", setPrice)}>           // what's wrong + "Use …" fix
 *   <ErrorSummary issues={live.visible} … />  next to submit
 *   onSubmit: if (!live.submit()) return;                     // reveals all; blocks on errors only
 *
 * Colours (app/globals.css): red = error, blocks saving; amber = warning,
 * allowed but probably wrong; green = a field the user just corrected.
 * A field shows its issue as soon as it has been typed in (or left), and every
 * issue shows after a submit attempt.
 */
export function useLiveIssues<K extends string>(issues: Partial<Record<K, FieldIssue>>) {
  const [touched, setTouched] = useState<Partial<Record<K, true>>>({});
  const [submitted, setSubmitted] = useState(false);
  // Fields that were shown wrong at some point; once clean they show green ("now right").
  const [everWrong, setEverWrong] = useState<Partial<Record<K, true>>>({});

  const isShown = useCallback((key: K) => submitted || !!touched[key], [submitted, touched]);
  // Adjusting state while rendering (React's derived-state pattern), guarded so it settles in one pass.
  const newlyWrong = (Object.keys(issues) as K[]).filter((key) => issues[key] && (submitted || touched[key]) && !everWrong[key]);
  if (newlyWrong.length) setEverWrong((w) => ({ ...w, ...Object.fromEntries(newlyWrong.map((k) => [k, true])) }));

  const touch = useCallback((key: K) => setTouched((t) => (t[key] ? t : { ...t, [key]: true })), []);
  const show = useCallback((key: K): FieldIssue | undefined => (isShown(key) ? issues[key] : undefined), [issues, isShown]);

  /** Props for the input: aria-invalid (red) or data-field-state warning/ok, and touch-on-type/blur. */
  const inputProps = useCallback(
    (key: K) => {
      const issue = isShown(key) ? issues[key] : undefined;
      const severity = issue ? (issue.severity ?? "error") : null;
      const state = severity === "warning" ? "warning" : !severity && everWrong[key] ? "ok" : undefined;
      return {
        "aria-invalid": severity === "error" ? (true as const) : undefined,
        "data-field-state": state,
        onBlur: () => touch(key),
        onInput: () => touch(key),
      };
    },
    [issues, isShown, touch, everWrong],
  );

  /** The text under a field: its issue with a one-click fix, a green "Looks right" once corrected, or null. */
  const message = useCallback(
    (key: K, onApply?: (value: string) => void) => {
      const issue = isShown(key) ? issues[key] : undefined;
      if (issue) return <IssueText issue={issue} onApply={onApply} />;
      if (everWrong[key]) return <span className="text-ok">✓ Looks right</span>;
      return null;
    },
    [issues, isShown, everWrong],
  );

  const visible = useMemo(() => {
    const out: Partial<Record<K, FieldIssue>> = {};
    for (const key of Object.keys(issues) as K[]) if (isShown(key) && issues[key]) out[key] = issues[key];
    return out;
  }, [issues, isShown]);
  const hasErrors = Object.values<FieldIssue | undefined>(issues).some((i) => i && (i.severity ?? "error") === "error");

  /** Call at the start of submit: reveals every issue; true when nothing blocks saving (warnings don't). */
  const submit = useCallback(() => {
    setSubmitted(true);
    return !hasErrors;
  }, [hasErrors]);
  const reset = useCallback(() => {
    setSubmitted(false);
    setTouched({});
    setEverWrong({});
  }, []);

  return { show, touch, inputProps, message, visible, hasErrors, submit, submitted, reset };
}

export function IssueText({ issue, onApply }: { issue: FieldIssue; onApply?: (value: string) => void }) {
  const warning = issue.severity === "warning";
  return (
    <span className={`flex flex-wrap items-baseline gap-x-2 gap-y-1 ${warning ? "text-warning" : "text-error"}`}>
      <span>
        <span aria-hidden className="mr-1 font-semibold">{warning ? "△" : "!"}</span>
        {issue.message}
      </span>
      {issue.suggestion && onApply ? (
        <button
          type="button"
          onClick={() => onApply(issue.suggestion!.value)}
          className={`border px-1.5 py-0.5 text-[0.75rem] font-medium text-ink transition-colors ${warning ? "border-warning/60 hover:border-warning hover:bg-warning/10" : "border-error/60 hover:border-error hover:bg-error/10"}`}
        >
          {issue.suggestion.label}
        </button>
      ) : null}
    </span>
  );
}

/** Lists every visible issue next to the submit button; clicking one jumps to that field. */
export function ErrorSummary<K extends string>({
  issues,
  labels,
  fieldId,
}: {
  issues: Partial<Record<K, FieldIssue>>;
  labels: Record<K, string>;
  /** DOM id of a field's input, for focusing it. */
  fieldId: (key: K) => string;
}) {
  const entries = (Object.entries(issues) as [K, FieldIssue | undefined][]).filter((e): e is [K, FieldIssue] => !!e[1]);
  if (!entries.length) return null;
  const errors = entries.filter(([, i]) => (i.severity ?? "error") === "error").length;
  const warnings = entries.length - errors;
  const tone = errors ? "border-error/60 bg-error/5" : "border-warning/60 bg-warning/5";
  return (
    <div role="alert" aria-live="assertive" className={`border px-4 py-3 text-sm ${tone}`}>
      <p className={`font-semibold ${errors ? "text-error" : "text-warning"}`}>
        {errors ? `Fix ${errors} ${errors === 1 ? "entry" : "entries"} before saving` : "Check before saving"}
        {warnings && errors ? ` · ${warnings} to check` : ""}
      </p>
      <ul className="mt-2 space-y-1 text-ink-2">
        {entries.map(([key, issue]) => (
          <li key={key}>
            <button
              type="button"
              className="text-left underline decoration-rule underline-offset-2 hover:text-ink"
              onClick={() => {
                const el = document.getElementById(fieldId(key));
                el?.scrollIntoView({ block: "center", behavior: "smooth" });
                el?.focus({ preventScroll: true });
              }}
            >
              <span aria-hidden className={(issue.severity ?? "error") === "error" ? "text-error" : "text-warning"}>{(issue.severity ?? "error") === "error" ? "! " : "△ "}</span>
              <span className="font-medium text-ink">{labels[key]}</span>: {issue.message}
              {issue.suggestion ? ` (${issue.suggestion.label}?)` : ""}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
