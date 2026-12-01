"use client";

import { useActionState, useState, useTransition } from "react";
import { Button, ConfirmDialog, Field, Input, Notice } from "@/components/ui/ui";
import { changeAccessCodeAction, logoutAction, revokeSessionAction, signOutEverywhereAction, type ChangeCodeState } from "@/lib/auth/actions";

export function ChangeCodeForm() {
  const [state, action, pending] = useActionState<ChangeCodeState, FormData>(changeAccessCodeAction, { error: null, success: null });
  return (
    // Remount after a successful change so the fields clear.
    <form action={action} className="max-w-md space-y-4" key={state.success ? state.at : "form"}>
      <Field label="Current code" htmlFor="access-current">
        <Input id="access-current" name="current" type="password" autoComplete="current-password" required maxLength={256} />
      </Field>
      <Field label="New code" htmlFor="access-next" hint="Any passphrase of 8 or more characters. Longer is stronger.">
        <Input id="access-next" name="next" type="password" autoComplete="new-password" required minLength={8} maxLength={256} />
      </Field>
      <Field label="Confirm new code" htmlFor="access-confirm">
        <Input id="access-confirm" name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={256} />
      </Field>
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      {state.success ? <Notice tone="success">{state.success}</Notice> : null}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={pending}>
          Change code
        </Button>
      </div>
    </form>
  );
}

export function RevokeSessionButton({ sessionId }: { sessionId: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-3">
      {error ? <span className="text-[0.8125rem] text-danger">{error}</span> : null}
      <Button
        size="sm"
        variant="secondary"
        loading={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await revokeSessionAction(sessionId);
            setError(result.ok ? null : result.error);
          })
        }
      >
        Sign out
      </Button>
    </span>
  );
}

export function SignOutButtons() {
  const [confirm, setConfirm] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-wrap gap-2">
      <form action={logoutAction}>
        <Button type="submit" variant="secondary">
          Sign out of this browser
        </Button>
      </form>
      <Button variant="ghost" onClick={() => setConfirm(true)}>
        Sign out everywhere
      </Button>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => startTransition(() => signOutEverywhereAction())}
        loading={pending}
        title="Sign out everywhere?"
        confirmLabel="Sign out everywhere"
        description="Every session ends, this one included. You will need the access code to come back in."
      />
    </div>
  );
}
