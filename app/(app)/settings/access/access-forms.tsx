"use client";

import { useState, useTransition } from "react";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { Button, ConfirmDialog, Field, Input, Notice } from "@/components/ui/ui";
import {
  changeAccessCodeAction,
  logoutAction,
  logoutAndForgetDeviceAction,
  revokeAllDevicesAction,
  revokeDeviceAction,
  revokeSessionAction,
  signOutEverywhereAction,
} from "@/lib/auth/actions";
import { CHANGE_CODE_FIELD_LABELS, codeStrengthHint, validateChangeCodeForm } from "@/lib/journal/settings-validation";

export function ChangeCodeForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ error: string | null; success: string | null }>({ error: null, success: null });

  const live = useLiveIssues(validateChangeCodeForm({ current, next, confirm }));
  const strength = codeStrengthHint(next);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!live.submit()) return;
    const formData = new FormData();
    formData.set("current", current);
    formData.set("next", next);
    formData.set("confirm", confirm);
    startTransition(async () => {
      const res = await changeAccessCodeAction({ error: null, success: null }, formData);
      setResult(res);
      if (res.success) {
        setCurrent("");
        setNext("");
        setConfirm("");
        live.reset();
      }
    });
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4" noValidate>
      <Field label="Current code" htmlFor="access-current" error={live.message("current")}>
        <Input
          id="access-current"
          name="current"
          type="password"
          autoComplete="current-password"
          maxLength={256}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          {...live.inputProps("current")}
        />
      </Field>
      <Field
        label="New code"
        htmlFor="access-next"
        hint={!live.show("next") ? "Any passphrase of 8 or more characters. Longer is stronger." : undefined}
        error={live.message("next")}
        aside={strength ? <span className={strength.tone === "ok" ? "text-ok" : "text-muted"}>{strength.label}</span> : undefined}
      >
        <Input
          id="access-next"
          name="next"
          type="password"
          autoComplete="new-password"
          maxLength={256}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          {...live.inputProps("next")}
        />
      </Field>
      <Field label="Confirm new code" htmlFor="access-confirm" error={live.message("confirm")}>
        <Input
          id="access-confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          maxLength={256}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          {...live.inputProps("confirm")}
        />
      </Field>
      <ErrorSummary issues={live.visible} labels={CHANGE_CODE_FIELD_LABELS} fieldId={(k) => `access-${k}`} />
      {result.error ? <Notice tone="error">{result.error}</Notice> : null}
      {result.success ? <Notice tone="success">{result.success}</Notice> : null}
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
      <form action={logoutAndForgetDeviceAction}>
        <Button type="submit" variant="ghost">
          Sign out and forget this device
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
        description="Every session ends, this one included, and every trusted device is revoked. You will need the access code to come back in."
      />
    </div>
  );
}

export function RevokeDeviceButton({ deviceId, current }: { deviceId: string; current: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-3">
      {error ? <span className="text-[0.8125rem] text-danger">{error}</span> : null}
      <Button
        size="sm"
        variant="secondary"
        loading={pending}
        aria-label={current ? "Revoke this device" : undefined}
        onClick={() =>
          startTransition(async () => {
            const result = await revokeDeviceAction(deviceId);
            setError(result.ok ? null : result.error);
          })
        }
      >
        Revoke
      </Button>
    </span>
  );
}

export function RevokeAllDevicesButton({ count }: { count: number }) {
  const [confirm, setConfirm] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="ghost" onClick={() => setConfirm(true)}>
        Revoke all devices
      </Button>
      {error ? <span className="text-[0.8125rem] text-danger">{error}</span> : null}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          startTransition(async () => {
            const result = await revokeAllDevicesAction();
            setError(result.ok ? null : result.error);
            setConfirm(false);
          })
        }
        loading={pending}
        title="Revoke all trusted devices?"
        confirmLabel="Revoke all"
        description={`${count === 1 ? "The trusted device loses" : `All ${count} trusted devices lose`} trust, this one included. Sessions stay signed in. Each browser becomes trusted again the next time it enters the code.`}
      />
    </div>
  );
}
