"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { createAccountAction, updateAccountAction } from "@/lib/journal/actions/accounts";
import type { PhaseDraft } from "@/lib/journal/account-input";
import { rulesSchema, type PhaseRules } from "@/lib/journal/calc/rules";
import {
  ACCOUNT_KINDS,
  ACCOUNT_KIND_LABELS,
  ACCOUNT_STATUSES,
  ASSET_CLASS_LABELS,
  ASSET_CLASSES,
  CHALLENGE_TYPES,
  CHALLENGE_TYPE_LABELS,
  CRYPTO_MARKET_TYPES,
  DEFAULT_PHASES,
  MARKET_TYPE_LABELS,
  PHASE_KINDS,
  type AssetClass,
  type ChallengeType,
} from "@/lib/journal/constants";
import type { AccountRow } from "@/lib/journal/server/accounts";
import { useToast } from "@/components/ui/toast";
import { ErrorSummary, IssueText, useLiveIssues } from "@/components/ui/field-issues";
import { Button, Field, Input, Notice, Panel, Select, Textarea } from "@/components/ui/ui";
import { ACCOUNT_FIELD_LABELS, allTimeZones, normalizeCurrency, validateAccountForm, type AccountFieldKey, type FieldIssues } from "@/lib/journal/account-validation";
import { RulesEditor } from "./rules-editor";

const EMPTY_RULES = rulesSchema.parse({});

/** Today in the browser's zone. Only called after the user has typed a purchase date (never while prerendering). */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export type RuleTemplateOption = { id: string; name: string; firmId: string | null; assetClass: AssetClass | null; rules: PhaseRules };

type DraftPhase = { key: string; name: string; kind: PhaseDraft["kind"]; ruleTemplateId: string | null; rules: PhaseRules };

function defaultPhasesFor(challengeType: ChallengeType): DraftPhase[] {
  return DEFAULT_PHASES[challengeType].map((p, i) => ({ key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`, name: p.name, kind: p.kind, ruleTemplateId: null, rules: EMPTY_RULES }));
}

export function AccountForm({
  mode,
  initial,
  firms,
  templates,
}: {
  mode: "create" | "edit";
  initial?: AccountRow;
  firms: { id: string; name: string }[];
  templates: RuleTemplateOption[];
}) {
  const router = useRouter();
  const toast = useToast();
  const formId = useId();
  const [pending, startTransition] = useTransition();
  /** A server rejection: shown under its field when the form has one, otherwise in the notice + a toast. */
  const [serverError, setServerError] = useState<{ field?: string; message: string } | null>(null);

  const [firmId, setFirmId] = useState(initial?.firmId ?? "");
  const [nickname, setNickname] = useState(initial?.nickname ?? "");
  const [assetClass, setAssetClass] = useState<AssetClass>(initial?.assetClass ?? "forex");
  const [marketType, setMarketType] = useState(initial?.marketType ?? CRYPTO_MARKET_TYPES[0]);
  const [accountKind, setAccountKind] = useState(initial?.accountKind ?? "evaluation");
  const [challengeType, setChallengeType] = useState<ChallengeType>((initial?.challengeType as ChallengeType) ?? "two_step");
  const [platform, setPlatform] = useState(initial?.platform ?? "");
  const [accountSize, setAccountSize] = useState(initial?.accountSize !== null && initial?.accountSize !== undefined ? String(initial.accountSize) : "");
  const [currency, setCurrency] = useState(initial?.currency ?? "USD");
  const [purchaseDate, setPurchaseDate] = useState(initial?.purchaseDate ?? "");
  const [purchaseFee, setPurchaseFee] = useState(initial?.purchaseFee !== null && initial?.purchaseFee !== undefined ? String(initial.purchaseFee) : "");
  const [purchaseCurrency, setPurchaseCurrency] = useState(initial?.purchaseCurrency ?? "");
  const [status, setStatus] = useState(initial?.status ?? "active");
  const [startingBalance, setStartingBalance] = useState(initial ? String(initial.startingBalance) : "");
  const [recordedBalance, setRecordedBalance] = useState(initial?.recordedBalance !== null && initial?.recordedBalance !== undefined ? String(initial.recordedBalance) : "");
  const [recordedEquity, setRecordedEquity] = useState(initial?.recordedEquity !== null && initial?.recordedEquity !== undefined ? String(initial.recordedEquity) : "");
  const [externalRef, setExternalRef] = useState(initial?.externalRef ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [timezone, setTimezone] = useState(initial?.timezone ?? "UTC");
  const [dailyResetTime, setDailyResetTime] = useState(initial?.dailyResetTime ?? "00:00");
  const [warningThresholdPct, setWarningThresholdPct] = useState(initial ? String(initial.warningThresholdPct) : "80");

  const [phases, setPhases] = useState<DraftPhase[]>(() => defaultPhasesFor(challengeType));
  const [expanded, setExpanded] = useState<string | null>(phases[0]?.key ?? null);
  const [zoneList, setZoneList] = useState<string[]>([]);

  const id = (key: AccountFieldKey) => `${formId}-${key}`;
  const clientIssues = validateAccountForm(
    {
      nickname,
      platform,
      accountSize,
      currency,
      startingBalance,
      recordedBalance,
      recordedEquity,
      // Purchase details are fixed after creation, so they're only checked while creating.
      purchaseDate: mode === "create" ? purchaseDate : "",
      purchaseFee: mode === "create" ? purchaseFee : "",
      purchaseCurrency: mode === "create" ? purchaseCurrency : "",
      timezone,
      dailyResetTime,
      warningThresholdPct,
      phaseNames: mode === "create" ? phases.map((p) => p.name) : null,
    },
    mode === "create" && purchaseDate ? localToday() : "9999-12-31",
  );
  const serverField = serverError?.field && serverError.field in ACCOUNT_FIELD_LABELS ? (serverError.field as AccountFieldKey) : null;
  const issues: FieldIssues = serverField && !clientIssues[serverField] ? { ...clientIssues, [serverField]: { message: serverError!.message } } : clientIssues;
  const live = useLiveIssues(issues);

  function fields() {
    return {
      firmId: firmId || null,
      nickname: nickname.trim(),
      assetClass,
      marketType: assetClass === "crypto" ? marketType : null,
      accountKind: accountKind as (typeof ACCOUNT_KINDS)[number],
      challengeType,
      platform: platform.trim(),
      accountSize: accountSize === "" ? null : Number(accountSize),
      currency: normalizeCurrency(currency),
      purchaseDate: purchaseDate || null,
      purchaseFee: purchaseFee === "" ? null : Number(purchaseFee),
      purchaseCurrency: purchaseCurrency.trim() ? normalizeCurrency(purchaseCurrency) : null,
      status,
      startingBalance: Number(startingBalance) || 0,
      recordedBalance: recordedBalance === "" ? null : Number(recordedBalance),
      recordedEquity: recordedEquity === "" ? null : Number(recordedEquity),
      externalRef: externalRef.trim(),
      notes: notes.trim(),
      // Everything is private; there is no public journal.
      publicNotes: "",
      visibility: "private" as const,
      publicFields: {},
      timezone: timezone.trim() || "UTC",
      dailyResetTime,
      warningThresholdPct: Number(warningThresholdPct) || 80,
    };
  }

  function submit() {
    setServerError(null);
    // Reveals every issue (red = must fix, amber = check) and blocks saving only on errors.
    if (!live.submit()) return;
    const base = fields();
    startTransition(async () => {
      if (mode === "create") {
        const res = await createAccountAction({
          ...base,
          phases: phases.map((p) => ({ name: p.name.trim() || "Phase", kind: p.kind, ruleTemplateId: p.ruleTemplateId, rules: p.rules })),
        });
        if (!res.ok) {
          setServerError({ field: res.field, message: res.error });
          toast.show(res.error, "error");
          return;
        }
        toast.show(`Opened "${base.nickname}"`, "success");
        router.push(`/accounts/${res.data.id}`);
        return;
      }
      if (!initial) return;
      const res = await updateAccountAction(initial.id, base);
      if (!res.ok) {
        setServerError({ field: res.field, message: res.error });
        toast.show(res.error, "error");
        return;
      }
      toast.show("Account saved", "success");
      router.push(`/accounts/${initial.id}`);
    });
  }

  function movePhase(index: number, dir: "up" | "down") {
    const to = dir === "up" ? index - 1 : index + 1;
    if (to < 0 || to >= phases.length) return;
    const next = [...phases];
    const [item] = next.splice(index, 1);
    next.splice(to, 0, item);
    setPhases(next);
  }

  function updatePhase(key: string, patch: Partial<DraftPhase>) {
    setPhases((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }

  const relevantTemplates = templates.filter((t) => (!t.firmId || t.firmId === firmId) && (!t.assetClass || t.assetClass === assetClass));

  return (
    <form
      id={formId}
      className="space-y-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {serverError && !serverField ? <Notice tone="error">{serverError.message}</Notice> : null}

      <Panel title="Basics">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nickname" htmlFor={id("nickname")} error={live.message("nickname", setNickname)}>
            <Input id={id("nickname")} value={nickname} onChange={(e) => setNickname(e.target.value)} data-autofocus required {...live.inputProps("nickname")} />
          </Field>
          <Field label="Firm" htmlFor={`${formId}-firm`}>
            <Select id={`${formId}-firm`} value={firmId} onChange={(e) => setFirmId(e.target.value)}>
              <option value="">No firm (personal/demo)</option>
              {firms.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Asset class" htmlFor={`${formId}-asset`}>
            <Select id={`${formId}-asset`} value={assetClass} onChange={(e) => setAssetClass(e.target.value as AssetClass)} disabled={mode === "edit"}>
              {ASSET_CLASSES.map((a) => (
                <option key={a} value={a}>{ASSET_CLASS_LABELS[a]}</option>
              ))}
            </Select>
          </Field>
          {assetClass === "crypto" ? (
            <Field label="Market type" htmlFor={`${formId}-market`}>
              <Select id={`${formId}-market`} value={marketType ?? ""} onChange={(e) => setMarketType(e.target.value)}>
                {CRYPTO_MARKET_TYPES.map((m) => (
                  <option key={m} value={m}>{MARKET_TYPE_LABELS[m]}</option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label="Account kind" htmlFor={`${formId}-kind`}>
            <Select id={`${formId}-kind`} value={accountKind} onChange={(e) => setAccountKind(e.target.value)}>
              {ACCOUNT_KINDS.map((k) => (
                <option key={k} value={k}>{ACCOUNT_KIND_LABELS[k]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Challenge type" htmlFor={`${formId}-challenge`}>
            <Select
              id={`${formId}-challenge`}
              value={challengeType}
              onChange={(e) => {
                const ct = e.target.value as ChallengeType;
                setChallengeType(ct);
                if (mode === "create") {
                  setPhases(defaultPhasesFor(ct));
                  setExpanded(null);
                }
              }}
            >
              {CHALLENGE_TYPES.map((c) => (
                <option key={c} value={c}>{CHALLENGE_TYPE_LABELS[c]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Platform" htmlFor={id("platform")} hint="MT4, MT5, cTrader, DXtrade…" error={live.message("platform", setPlatform)}>
            <Input id={id("platform")} value={platform} onChange={(e) => setPlatform(e.target.value)} {...live.inputProps("platform")} />
          </Field>
          <Field label="Status" htmlFor={`${formId}-status`}>
            <Select id={`${formId}-status`} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              {ACCOUNT_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </Select>
          </Field>
        </div>
      </Panel>

      <Panel title="Size and currency">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Account size" htmlFor={id("accountSize")} hint="The challenge/account size as advertised (optional if it's the same as the starting balance)." error={live.message("accountSize", setAccountSize)}>
            <Input id={id("accountSize")} inputMode="decimal" value={accountSize} onChange={(e) => setAccountSize(e.target.value)} {...live.inputProps("accountSize")} />
          </Field>
          <Field label="Currency" htmlFor={id("currency")} hint="3-letter code: USD, EUR, GBP, USDT…" error={live.message("currency", setCurrency)}>
            <Input id={id("currency")} value={currency} maxLength={8} onChange={(e) => setCurrency(e.target.value.toUpperCase())} required {...live.inputProps("currency")} />
          </Field>
          <Field label="Starting balance" htmlFor={id("startingBalance")} error={live.message("startingBalance", setStartingBalance)}>
            <Input id={id("startingBalance")} inputMode="decimal" value={startingBalance} onChange={(e) => setStartingBalance(e.target.value)} required {...live.inputProps("startingBalance")} />
          </Field>
          <Field label="Recorded balance" htmlFor={id("recordedBalance")} hint="Latest balance you know of, for the accounts list." error={live.message("recordedBalance", setRecordedBalance)}>
            <Input id={id("recordedBalance")} inputMode="decimal" value={recordedBalance} onChange={(e) => setRecordedBalance(e.target.value)} {...live.inputProps("recordedBalance")} />
          </Field>
          <Field label="Recorded equity" htmlFor={id("recordedEquity")} error={live.message("recordedEquity", setRecordedEquity)}>
            <Input id={id("recordedEquity")} inputMode="decimal" value={recordedEquity} onChange={(e) => setRecordedEquity(e.target.value)} {...live.inputProps("recordedEquity")} />
          </Field>
        </div>
      </Panel>

      <Panel title="Purchase">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Purchase date" htmlFor={id("purchaseDate")} error={live.message("purchaseDate", setPurchaseDate)}>
            <Input id={id("purchaseDate")} type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} disabled={mode === "edit"} {...live.inputProps("purchaseDate")} />
          </Field>
          <Field label="Purchase fee" htmlFor={id("purchaseFee")} hint={mode === "create" ? "Recorded as a purchase transaction." : undefined} error={live.message("purchaseFee", setPurchaseFee)}>
            <Input id={id("purchaseFee")} inputMode="decimal" value={purchaseFee} onChange={(e) => setPurchaseFee(e.target.value)} disabled={mode === "edit"} {...live.inputProps("purchaseFee")} />
          </Field>
          <Field label="Purchase currency" htmlFor={id("purchaseCurrency")} hint="3-letter code. Defaults to the account currency." error={live.message("purchaseCurrency", setPurchaseCurrency)}>
            <Input id={id("purchaseCurrency")} value={purchaseCurrency} maxLength={8} onChange={(e) => setPurchaseCurrency(e.target.value.toUpperCase())} disabled={mode === "edit"} {...live.inputProps("purchaseCurrency")} />
          </Field>
        </div>
        {mode === "edit" ? <p className="mt-3 text-[0.8125rem] text-muted">Purchase details are set once, at creation — use Purchases &amp; payouts to record a reset or another fee.</p> : null}
      </Panel>

      <Panel title="Private details">
        <div className="space-y-4">
          <Field label="External reference" htmlFor={`${formId}-ref`} hint="Broker account number or login id. Never shown publicly — do not store a password here.">
            <Input id={`${formId}-ref`} value={externalRef} onChange={(e) => setExternalRef(e.target.value)} />
          </Field>
          <Field label="Private notes" htmlFor={`${formId}-notes`}>
            <Textarea id={`${formId}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
          </Field>
        </div>
      </Panel>

      <Panel title="Time and limits">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Time zone"
            htmlFor={id("timezone")}
            hint="A place, e.g. Asia/Kolkata, Europe/London, America/New_York. Start typing to pick."
            error={live.message("timezone", setTimezone)}
            aside={
              <button type="button" className="underline decoration-rule underline-offset-2 hover:text-ink" onClick={() => { setTimezone(browserTimeZone()); live.touch("timezone"); }}>
                Use my time zone
              </button>
            }
          >
            <Input
              id={id("timezone")}
              value={timezone}
              list={`${formId}-zones`}
              autoComplete="off"
              onChange={(e) => setTimezone(e.target.value)}
              {...live.inputProps("timezone")}
              onFocus={() => { if (!zoneList.length) setZoneList(allTimeZones()); }}
            />
            <datalist id={`${formId}-zones`}>
              {zoneList.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
          </Field>
          <Field label="Daily reset time" htmlFor={id("dailyResetTime")} hint="When the firm's trading day resets, in the time zone above." error={live.message("dailyResetTime", setDailyResetTime)}>
            <Input id={id("dailyResetTime")} type="time" value={dailyResetTime} onChange={(e) => setDailyResetTime(e.target.value)} {...live.inputProps("dailyResetTime")} />
          </Field>
          <Field label="Warning threshold (%)" htmlFor={id("warningThresholdPct")} hint="Warn once this share of a limit is used." error={live.message("warningThresholdPct", setWarningThresholdPct)}>
            <Input id={id("warningThresholdPct")} inputMode="decimal" value={warningThresholdPct} onChange={(e) => setWarningThresholdPct(e.target.value)} {...live.inputProps("warningThresholdPct")} />
          </Field>
        </div>
      </Panel>

      {mode === "create" ? (
        <Panel
          title="Phases"
          description="Prefilled from the challenge type you picked above. Rename, reorder, add or remove phases, and optionally start each one from a saved rule template."
          actions={
            <Button type="button" variant="ghost" size="sm" onClick={() => { setPhases(defaultPhasesFor(challengeType)); setExpanded(null); }}>
              Reset to defaults
            </Button>
          }
        >
          {live.show("phases") ? <div id={id("phases")} tabIndex={-1} className="mb-3 text-[0.8125rem]"><IssueText issue={live.show("phases")!} /></div> : null}
          <ul className="space-y-3">
            {phases.map((p, i) => (
              <li key={p.key} className="border border-rule-soft">
                <div className="flex flex-wrap items-end gap-3 p-3">
                  <span className="meta w-14 shrink-0">Phase {i + 1}</span>
                  <Field label="Name" className="w-40">
                    <Input value={p.name} aria-invalid={live.show("phases") && !p.name.trim() ? true : undefined} onChange={(e) => { updatePhase(p.key, { name: e.target.value }); live.touch("phases"); }} />
                  </Field>
                  <Field label="Kind" className="w-36">
                    <Select value={p.kind} onChange={(e) => updatePhase(p.key, { kind: e.target.value as DraftPhase["kind"] })}>
                      {PHASE_KINDS.map((k) => (
                        <option key={k} value={k}>{k}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Start from template" className="w-56">
                    <Select
                      value={p.ruleTemplateId ?? ""}
                      onChange={(e) => {
                        const tid = e.target.value || null;
                        const tmpl = relevantTemplates.find((t) => t.id === tid);
                        updatePhase(p.key, { ruleTemplateId: tid, rules: tmpl ? tmpl.rules : p.rules });
                      }}
                    >
                      <option value="">None — type rules below</option>
                      {relevantTemplates.map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </Select>
                  </Field>
                  <div className="ml-auto flex items-center gap-1 pb-0.5">
                    <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => movePhase(i, "up")} aria-label={`Move ${p.name} up`}>↑</Button>
                    <Button type="button" variant="ghost" size="sm" disabled={i === phases.length - 1} onClick={() => movePhase(i, "down")} aria-label={`Move ${p.name} down`}>↓</Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setExpanded(expanded === p.key ? null : p.key)}>
                      {expanded === p.key ? "Hide rules" : "Edit rules"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-danger"
                      disabled={phases.length <= 1}
                      onClick={() => setPhases((ps) => ps.filter((x) => x.key !== p.key))}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
                {expanded === p.key ? (
                  <div className="border-t border-rule-soft bg-paper-2 p-4">
                    <RulesEditor value={p.rules} onChange={(rules) => updatePhase(p.key, { rules })} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={() =>
              setPhases((ps) => [
                ...ps,
                { key: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: `Phase ${ps.length + 1}`, kind: "evaluation", ruleTemplateId: null, rules: EMPTY_RULES },
              ])
            }
          >
            + Add phase
          </Button>
        </Panel>
      ) : null}

      <ErrorSummary issues={live.visible} labels={ACCOUNT_FIELD_LABELS} fieldId={id} />
      <div className="flex justify-end gap-2 border-t border-rule-soft pt-5">
        <Button type="button" variant="ghost" onClick={() => router.back()} disabled={pending}>Cancel</Button>
        <Button type="submit" variant="primary" loading={pending}>{mode === "create" ? "Open account" : "Save changes"}</Button>
      </div>
    </form>
  );
}
