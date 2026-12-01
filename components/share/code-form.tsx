"use client";

import { useActionState, useId } from "react";
import { useFormStatus } from "react-dom";
import { LockIcon } from "./entrance";

type CodeState = { error: string | null; at?: number };

/**
 * One-field access-code form used by the owner entrance and the guest
 * entrance. The check happens in a Server Action; this only collects the
 * code and shows the pending pulse and the error.
 */
export function CodeForm({
  action,
  label,
  submitLabel = "Enter",
  next,
  autoComplete = "current-password",
}: {
  action: (state: CodeState, formData: FormData) => Promise<CodeState>;
  label: string;
  submitLabel?: string;
  next?: string;
  autoComplete?: string;
}) {
  const [state, formAction] = useActionState(action, { error: null });
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <form action={formAction} className="mt-8" noValidate>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Field id={id} errorId={state.error ? errorId : undefined} autoComplete={autoComplete} label={label} submitLabel={submitLabel} />
      <div className="mt-3 min-h-6" aria-live="polite">
        {state.error ? (
          <p
            key={state.at}
            id={errorId}
            role="alert"
            className="text-[0.8125rem] text-graphite-200 transition-[opacity,translate] duration-300 ease-out starting:translate-y-1 starting:opacity-0"
          >
            {state.error}
          </p>
        ) : null}
      </div>
    </form>
  );
}

function Field({ id, errorId, autoComplete, label, submitLabel }: { id: string; errorId?: string; autoComplete: string; label: string; submitLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <div
      className={
        "group flex items-center gap-3 border-b bg-transparent pb-2 transition-colors duration-300 focus-within:border-graphite-50 " +
        (errorId ? "border-graphite-300" : "border-graphite-600 hover:border-graphite-400")
      }
    >
      <LockIcon className={"shrink-0 text-graphite-500 transition-colors duration-300 group-focus-within:text-graphite-200 " + (pending ? "animate-pulse text-graphite-200" : "")} />
      <input
        id={id}
        name="code"
        type="password"
        required
        autoFocus
        autoComplete={autoComplete}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={256}
        placeholder={label}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        readOnly={pending}
        className="h-11 min-w-0 flex-1 bg-transparent font-mono text-base tracking-[0.08em] text-graphite-50 caret-graphite-50 placeholder:font-sans placeholder:tracking-normal placeholder:text-graphite-500 focus:outline-none"
      />
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending || undefined}
        className="label shrink-0 px-1 py-2 text-graphite-300 transition-colors duration-200 hover:text-graphite-50 focus-visible:text-graphite-50 disabled:cursor-wait"
      >
        <span className={pending ? "animate-pulse" : undefined}>{pending ? "Checking" : submitLabel}</span>
        <span aria-hidden className="ml-1.5 inline-block transition-transform duration-200 group-focus-within:translate-x-0.5">
          →
        </span>
      </button>
    </div>
  );
}
