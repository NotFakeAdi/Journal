"use client";

import { useId, useState, useTransition } from "react";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { Button, Field, Input, Notice, Select } from "@/components/ui/ui";
import { createShareAction, previewShareAction } from "@/lib/share/actions";
import {
  defaultPermissions,
  type PermissionFlags,
} from "@/lib/share/permissions";
import {
  REPORT_SCOPE_LABELS,
  SHARE_RESOURCE_LABELS,
  type CreatedShare,
  type ReportScope,
  type ShareResourceOptions,
  type ShareResourceType,
} from "@/lib/share/types";
import {
  SHARE_FIELD_LABELS,
  validateShareCreateForm,
  type ShareExpiryChoice,
} from "@/lib/journal/settings-validation";
import { PermissionsPicker } from "./permissions-picker";
import { ShareCreated } from "./share-created";
import { SharePreview } from "./share-preview";

/**
 * Create a guest share. With `fixed`, the resource is given (ShareButton on a
 * trade or review page); otherwise the owner picks one from `options`.
 * The category checklist starts at "Performance only"; the live preview next
 * to it is the server projection with the chosen flags.
 */
export function ShareCreateForm({
  options,
  fixed,
  onCreated,
}: {
  options?: ShareResourceOptions;
  fixed?: {
    resourceType: ShareResourceType;
    resourceId?: string;
    defaultTitle: string;
  };
  onCreated?: (share: CreatedShare) => void;
}) {
  const id = useId();
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;

  const [resourceType, setResourceType] = useState<ShareResourceType>(
    fixed?.resourceType ?? "trade",
  );
  const [tradeId, setTradeId] = useState(
    fixed?.resourceType === "trade"
      ? (fixed.resourceId ?? "")
      : (options?.trades[0]?.id ?? ""),
  );
  const [reviewId, setReviewId] = useState(
    fixed && fixed.resourceType !== "trade" ? (fixed.resourceId ?? "") : "",
  );
  const [scope, setScope] = useState<ReportScope>("combined");
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [title, setTitle] = useState(fixed?.defaultTitle ?? "");
  const [codeMode, setCodeMode] = useState<"generate" | "own">("generate");
  const [code, setCode] = useState("");
  const [expiry, setExpiry] = useState<ShareExpiryChoice>("7");
  const [expiresOn, setExpiresOn] = useState("");
  const [permissions, setPermissions] = useState<PermissionFlags>(() =>
    defaultPermissions(fixed?.resourceType ?? "trade"),
  );
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedShare | null>(null);
  const [pending, startTransition] = useTransition();

  const reviewKind =
    resourceType === "weekly_review"
      ? "weekly"
      : resourceType === "monthly_review"
        ? "monthly"
        : null;
  const reviews = (options?.reviews ?? []).filter((r) => r.kind === reviewKind);
  const effectiveReviewId = reviewId || reviews[0]?.id || "";

  function defaultTitleFor(type: ShareResourceType): string {
    if (type === "trade")
      return options?.trades.find((t) => t.id === tradeId)?.label ?? "Trade";
    if (type === "report") return `${REPORT_SCOPE_LABELS[scope]} report`;
    return SHARE_RESOURCE_LABELS[type];
  }

  const resourceChosen =
    resourceType === "trade"
      ? !!tradeId
      : resourceType === "report"
        ? true
        : !!effectiveReviewId;
  const effectiveTitle = title.trim() || defaultTitleFor(resourceType);
  const live = useLiveIssues(
    validateShareCreateForm({
      resourceType,
      resourceChosen,
      effectiveTitle,
      codeMode,
      code,
      expiry,
      expiresOn,
    }),
  );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!live.submit()) return;
    const resourceId =
      resourceType === "trade"
        ? tradeId
        : resourceType === "report"
          ? null
          : effectiveReviewId;
    startTransition(async () => {
      const result = await createShareAction({
        resourceType,
        resourceId,
        report: resourceType === "report" ? { scope, from, to } : null,
        title: effectiveTitle,
        generateCode: codeMode === "generate",
        code: codeMode === "own" ? code : null,
        expiry,
        expiresOn: expiry === "custom" ? expiresOn : null,
        permissions,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCode("");
      setCreated(result.data);
      onCreated?.(result.data);
    });
  }

  if (created) {
    return (
      <div className="space-y-4">
        <ShareCreated share={created} />
        <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
          Create another share
        </Button>
      </div>
    );
  }

  const previewResourceId =
    resourceType === "trade"
      ? tradeId
      : resourceType === "report"
        ? null
        : effectiveReviewId;
  const previewInput = {
    resourceType,
    resourceId: previewResourceId,
    report: resourceType === "report" ? { scope, from, to } : null,
    title: effectiveTitle,
    permissions,
  };
  const canPreview =
    resourceChosen &&
    (resourceType !== "report" || (!!from && !!to && from <= to));

  const resourceFieldId =
    resourceType === "trade"
      ? `${id}-trade`
      : reviewKind
        ? `${id}-review`
        : `${id}-type`;

  return (
    <form
      onSubmit={submit}
      className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]"
      noValidate
    >
      <div className="min-w-0 space-y-6">
        {!fixed ? (
          <Field label="What to share" htmlFor={`${id}-type`}>
            <Select
              id={`${id}-type`}
              value={resourceType}
              onChange={(e) => {
                const next = e.target.value as ShareResourceType;
                setResourceType(next);
                setPermissions(defaultPermissions(next));
              }}
            >
              {(Object.keys(SHARE_RESOURCE_LABELS) as ShareResourceType[]).map(
                (t) => (
                  <option key={t} value={t}>
                    {SHARE_RESOURCE_LABELS[t]}
                  </option>
                ),
              )}
            </Select>
          </Field>
        ) : null}

        {resourceType === "trade" && !fixed ? (
          <Field
            label="Trade"
            htmlFor={`${id}-trade`}
            hint={
              options?.trades.length ? "The most recent trades." : undefined
            }
            error={live.message("resource", undefined)}
          >
            {options?.trades.length ? (
              <Select
                id={`${id}-trade`}
                value={tradeId}
                onChange={(e) => setTradeId(e.target.value)}
                {...live.inputProps("resource")}
              >
                {options.trades.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </Select>
            ) : (
              <p className="text-sm text-muted">
                No trades yet. Log a trade first.
              </p>
            )}
          </Field>
        ) : null}

        {reviewKind && !fixed ? (
          <Field
            label={reviewKind === "weekly" ? "Weekly review" : "Monthly review"}
            htmlFor={`${id}-review`}
            error={live.message("resource", undefined)}
          >
            {reviews.length ? (
              <Select
                id={`${id}-review`}
                value={effectiveReviewId}
                onChange={(e) => setReviewId(e.target.value)}
                {...live.inputProps("resource")}
              >
                {reviews.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </Select>
            ) : (
              <p className="text-sm text-muted">
                No {reviewKind} reviews yet. Write one first.
              </p>
            )}
          </Field>
        ) : null}

        {resourceType === "report" ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Scope" htmlFor={`${id}-scope`}>
              <Select
                id={`${id}-scope`}
                value={scope}
                onChange={(e) => setScope(e.target.value as ReportScope)}
              >
                {(Object.keys(REPORT_SCOPE_LABELS) as ReportScope[]).map(
                  (s) => (
                    <option key={s} value={s}>
                      {REPORT_SCOPE_LABELS[s]}
                    </option>
                  ),
                )}
              </Select>
            </Field>
            <Field label="From" htmlFor={`${id}-from`}>
              <Input
                id={`${id}-from`}
                type="date"
                value={from}
                max={to || undefined}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Field>
            <Field label="To" htmlFor={`${id}-to`}>
              <Input
                id={`${id}-to`}
                type="date"
                value={to}
                min={from || undefined}
                onChange={(e) => setTo(e.target.value)}
              />
            </Field>
          </div>
        ) : null}

        <Field
          label="Title"
          htmlFor={`${id}-title`}
          hint="Shown to the guest on the entrance screen, before the code."
          error={live.message("title", (v) => setTitle(v))}
        >
          <Input
            id={`${id}-title`}
            value={title}
            maxLength={120}
            placeholder={defaultTitleFor(resourceType)}
            onChange={(e) => setTitle(e.target.value)}
            {...live.inputProps("title")}
          />
        </Field>

        <fieldset className="space-y-3">
          <legend className="label text-ink">Access code</legend>
          <div className="flex flex-wrap gap-5 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-code`}
                className="accent-ink"
                checked={codeMode === "generate"}
                onChange={() => setCodeMode("generate")}
              />
              Generate a 10-character code
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-code`}
                className="accent-ink"
                checked={codeMode === "own"}
                onChange={() => setCodeMode("own")}
              />
              Type my own
            </label>
          </div>
          {codeMode === "own" ? (
            <div className="space-y-1.5">
              <Input
                id={`${id}-code`}
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={code}
                maxLength={256}
                placeholder="At least 8 characters"
                aria-label="Access code"
                onChange={(e) => setCode(e.target.value)}
                {...live.inputProps("code")}
              />
              {live.message("code", undefined)}
            </div>
          ) : null}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Expires" htmlFor={`${id}-expiry`}>
            <Select
              id={`${id}-expiry`}
              value={expiry}
              onChange={(e) => setExpiry(e.target.value as ShareExpiryChoice)}
            >
              <option value="1">After 1 day</option>
              <option value="7">After 7 days</option>
              <option value="30">After 30 days</option>
              <option value="custom">On a date…</option>
              <option value="none">Never (until revoked)</option>
            </Select>
          </Field>
          {expiry === "custom" ? (
            <Field
              label="Expiry date"
              htmlFor={`${id}-on`}
              hint="The link closes at the end of that day (UTC)."
              error={live.message("expiresOn", (v) => setExpiresOn(v))}
            >
              <Input
                id={`${id}-on`}
                type="date"
                min={today}
                value={expiresOn}
                onChange={(e) => setExpiresOn(e.target.value)}
                {...live.inputProps("expiresOn")}
              />
            </Field>
          ) : null}
        </div>

        <PermissionsPicker
          resourceType={resourceType}
          value={permissions}
          onChange={setPermissions}
        />

        <ErrorSummary
          issues={live.visible}
          labels={SHARE_FIELD_LABELS}
          fieldId={(k) =>
            k === "resource"
              ? resourceFieldId
              : k === "code"
                ? `${id}-code`
                : k === "expiresOn"
                  ? `${id}-on`
                  : `${id}-title`
          }
        />
        {error ? <Notice tone="error">{error}</Notice> : null}

        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={pending}>
            Create share
          </Button>
        </div>
      </div>

      <div className="min-w-0 lg:sticky lg:top-4 lg:self-start">
        {canPreview ? (
          <SharePreview
            deps={JSON.stringify(previewInput)}
            load={() => previewShareAction(previewInput)}
          />
        ) : (
          <p className="border border-dashed border-rule-soft px-4 py-10 text-center text-sm text-muted">
            Choose what to share to see the guest preview.
          </p>
        )}
      </div>
    </form>
  );
}
