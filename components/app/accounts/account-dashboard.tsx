"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import {
  addPhaseAction,
  deleteAccountAction,
  deleteSnapshotAction,
  failPhaseAction,
  passPhaseAction,
  recordSnapshotAction,
  updateAccountStatusAction,
  updatePhaseRulesAction,
} from "@/lib/journal/actions/accounts";
import { AccountGoals } from "@/components/journal/AccountGoals";
import { goalInputs, hasGoals } from "@/lib/journal/calc/goals";
import { createTransactionAction } from "@/lib/journal/actions/transactions";
import { rulesSchema, type CheckStatus, type PhaseRules } from "@/lib/journal/calc/rules";
import { ESTIMATE_NOTE } from "@/lib/journal/calc/rules";
import {
  validatePhaseEndForm,
  validatePhaseNameForm,
  validateSnapshotForm,
  validateTransactionForm,
  type PhaseEndFieldKey,
  type SnapshotFieldKey,
  type TransactionFieldKey,
} from "@/lib/journal/account-subform-validation";
import {
  ACCOUNT_STATUSES,
  ASSET_CLASS_LABELS, FUNDING_LABELS, fundingSource,
  CHALLENGE_TYPE_LABELS,
  PHASE_KINDS,
  TRANSACTION_KIND_LABELS,
  TRANSACTION_KINDS,
  type AccountStatus,
  type ChallengeType,
  type TransactionKind,
} from "@/lib/journal/constants";
import type { AccountDetail } from "@/lib/journal/server/accounts";
import { LinkButton } from "@/components/ui/link-button";
import { useToast } from "@/components/ui/toast";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, Field, Input, Notice, Panel, Select, Textarea } from "@/components/ui/ui";
import { RulesEditor } from "./rules-editor";

const EMPTY_RULES = rulesSchema.parse({});

const PHASE_END_FIELD_LABELS: Record<PhaseEndFieldKey, string> = { endedOn: "End date", endingBalance: "Ending balance" };
const SNAPSHOT_FIELD_LABELS: Record<SnapshotFieldKey, string> = { balance: "Balance", equity: "Equity", takenAt: "Taken at" };
const TXN_FIELD_LABELS: Record<TransactionFieldKey, string> = { amount: "Amount", currency: "Currency", occurredOn: "Date", payoutSplitPct: "Payout split" };

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}
function nowLocalStr() {
  return new Date().toISOString().slice(0, 16);
}

const STATUS_TONE: Record<AccountStatus, "neutral" | "success" | "published" | "archived" | "warning"> = {
  purchased: "neutral",
  active: "success",
  passed: "published",
  failed: "archived",
  funded: "success",
  breached: "archived",
  expired: "archived",
  suspended: "warning",
  cancelled: "neutral",
  archived: "archived",
};

const CHECK_TONE: Record<CheckStatus, "neutral" | "success" | "warning" | "archived"> = {
  ok: "success",
  met: "success",
  in_progress: "neutral",
  warning: "warning",
  breached: "archived",
  unknown: "neutral",
};

function money(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export type RuleTemplateOption = { id: string; name: string; firmId: string | null; assetClass: "forex" | "crypto" | null; rules: PhaseRules };

export function AccountDashboard({ detail, templates, preparedAt }: { detail: AccountDetail; templates: RuleTemplateOption[]; preparedAt: string }) {
  const router = useRouter();
  const toast = useToast();
  const { account, phases, currentPhase, currentPhaseEvaluation, accountSummary, snapshots, trades, economics, tradeCount } = detail;
  const [, startTransition] = useTransition();
  const [statusBusy, setStatusBusy] = useState(false);
  const [passing, setPassing] = useState(false);
  const [failing, setFailing] = useState(false);
  const [addingPhase, setAddingPhase] = useState(false);
  const [editingRulesFor, setEditingRulesFor] = useState<string | null>(null);
  const [addingSnapshot, setAddingSnapshot] = useState(false);
  const [addingTxn, setAddingTxn] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletingSnapshot, setDeletingSnapshot] = useState<string | null>(null);

  function changeStatus(status: AccountStatus) {
    setStatusBusy(true);
    startTransition(async () => {
      const res = await updateAccountStatusAction(account.id, status);
      setStatusBusy(false);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      router.refresh();
    });
  }

  const goals =
    currentPhase && hasGoals(currentPhase.rules)
      ? goalInputs({
          rules: currentPhase.rules,
          startingBalance: currentPhase.startingBalance,
          currency: account.currency,
          timeZone: account.timezone,
          resetTime: account.dailyResetTime,
          trades: trades.filter((t) => t.phaseId === currentPhase.id),
          readings: [
            ...snapshots.map((s) => ({ equity: s.equity, balance: s.balance, takenAt: s.takenAt })),
            ...(account.recordedAt && (account.recordedEquity !== null || account.recordedBalance !== null)
              ? [{ equity: account.recordedEquity, balance: account.recordedBalance, takenAt: account.recordedAt }]
              : []),
          ],
        })
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ink pb-5">
        <div>
          <p className="label text-muted">
            {FUNDING_LABELS[fundingSource(account.accountKind)]} · {account.firmName ?? "No firm"} · {ASSET_CLASS_LABELS[account.assetClass]} · {CHALLENGE_TYPE_LABELS[account.challengeType as ChallengeType] ?? account.challengeType}
          </p>
          <h1 className="headline text-3xl md:text-4xl">{account.nickname}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[account.status]}>{account.status}</Badge>
            {currentPhase ? <Badge tone="neutral">{currentPhase.name}</Badge> : null}
            <span className="meta normal-case">
              {account.startingBalance.toFixed(2)} {account.currency} starting balance
            </span>
          </div>
          <p className="mt-2 text-[0.8125rem] text-muted">Private — only you can see this account.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Account status"
            value={account.status}
            disabled={statusBusy}
            onChange={(e) => changeStatus(e.target.value as AccountStatus)}
            className="w-40"
          >
            {ACCOUNT_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
          <LinkButton href={`/accounts/${account.id}/edit`} variant="secondary">Edit account</LinkButton>
          <Button variant="danger" onClick={() => setDeleting(true)}>Delete</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px border-y border-ink bg-rule-soft sm:grid-cols-4">
        <StatTile label="Closed trades" value={String(accountSummary.trades)} />
        <StatTile label="Win rate" value={accountSummary.winRate === null ? "—" : `${accountSummary.winRate}%`} />
        <StatTile label="Profit factor" value={accountSummary.profitFactor === null ? "—" : String(accountSummary.profitFactor)} />
        <StatTile
          label="Net P&L (closed)"
          value={`${money(accountSummary.net)} ${account.currency}`}
          tone={accountSummary.net >= 0 ? "success" : "danger"}
        />
      </div>

      {currentPhase && currentPhaseEvaluation ? (
        <Panel
          title={`Current phase: ${currentPhase.name}`}
          description={`Started ${currentPhase.startedOn ?? "—"} · starting balance ${currentPhase.startingBalance.toFixed(2)} ${account.currency}`}
          actions={
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditingRulesFor(currentPhase.id)}>Edit rules</Button>
              <Button variant="secondary" size="sm" onClick={() => setFailing(true)}>Fail phase</Button>
              <Button variant="primary" size="sm" onClick={() => setPassing(true)}>Pass phase</Button>
            </div>
          }
        >
          {goals ? <AccountGoals inputs={goals} preparedAt={preparedAt} /> : null}
          {currentPhaseEvaluation.checks.length === 0 ? (
            <p className="mt-4 text-sm text-muted">This phase has no rules set. Add them from &quot;Edit rules&quot;.</p>
          ) : (
            <details className="mt-5 border-t border-rule-soft pt-4" open={!goals}>
            <summary className="label cursor-pointer text-ink-2 hover:text-ink">All rule checks ({currentPhaseEvaluation.checks.length})</summary>
            <div className="mt-3"><Notice tone="warning">{ESTIMATE_NOTE}</Notice></div>
            <ul className="mt-4 space-y-3">
              {currentPhaseEvaluation.checks.map((c) => (
                <li key={c.key} className="border border-rule-soft p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-ink">{c.label}</span>
                    <Badge tone={CHECK_TONE[c.status]}>{c.status.replace(/_/g, " ")}</Badge>
                  </div>
                  <p className="mt-1 text-[0.8125rem] text-ink-2">{c.detail}</p>
                  <p className="meta mt-1 normal-case">
                    Basis: {c.basis === "closed_trades" ? "closed trades" : c.basis === "manual_snapshot" ? "your readings" : "not measured"}
                    {c.value !== null && c.limit !== null ? ` · ${c.value} of ${c.limit}` : ""}
                    {c.remaining !== null ? ` · ${c.remaining} remaining` : ""}
                  </p>
                  {c.progressPct !== null ? (
                    <div className="mt-2 h-1.5 w-full bg-paper-2">
                      <div
                        className={`h-full ${c.status === "breached" ? "bg-danger" : c.status === "warning" ? "bg-accent" : "bg-ink"}`}
                        style={{ width: `${Math.min(100, Math.max(0, c.progressPct))}%` }}
                      />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            </details>
          )}
        </Panel>
      ) : (
        <Notice tone="info">No active phase. Add one below to continue.</Notice>
      )}

      <Panel title="Phase history" actions={<Button variant="secondary" size="sm" onClick={() => setAddingPhase(true)}>+ Add phase</Button>}>
        <ul className="space-y-3">
          {phases.map((p) => (
            <li key={p.id} className="border border-rule-soft p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-ink">
                  {p.name}
                  {p.name.trim().toLowerCase() !== p.kind ? <span className="meta normal-case text-muted"> ({p.kind})</span> : null}
                </span>
                <Badge tone={STATUS_TONE[p.status as AccountStatus] ?? "neutral"}>{p.status}</Badge>
              </div>
              <p className="meta mt-1 normal-case">
                {p.startedOn ?? "—"} → {p.endedOn ?? "—"} · starting {p.startingBalance.toFixed(2)} {account.currency}
                {p.endingBalance !== null ? ` · ending ${p.endingBalance.toFixed(2)} ${account.currency}` : ""}
              </p>
              <p className="meta mt-1 normal-case">
                {p.summary.trades} trades · net {money(p.summary.net)} {account.currency} · {p.rulesSource || "Typed directly"}
              </p>
              <Button variant="ghost" size="sm" className="mt-2" onClick={() => setEditingRulesFor(p.id)}>View / edit rules</Button>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Balance & equity readings" actions={<Button variant="secondary" size="sm" onClick={() => setAddingSnapshot(true)}>+ Record reading</Button>}>
        {snapshots.length === 0 ? (
          <p className="text-sm text-muted">No readings recorded yet. These are checked against the drawdown rule alongside closed trades.</p>
        ) : (
          <ul className="divide-y divide-rule-soft">
            {snapshots.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                <span className="font-mono text-xs tabular text-ink-2">{new Date(s.takenAt).toLocaleString()}</span>
                <span className="text-ink">
                  {s.balance !== null ? `Balance ${s.balance.toFixed(2)}` : ""}
                  {s.balance !== null && s.equity !== null ? " · " : ""}
                  {s.equity !== null ? `Equity ${s.equity.toFixed(2)}` : ""}
                </span>
                <span className="flex-1 truncate text-muted">{s.note}</span>
                <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDeletingSnapshot(s.id)}>Delete</Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title="Economics"
        description="Purchases, resets, fees, refunds and payouts for this account."
        actions={<Button variant="secondary" size="sm" onClick={() => setAddingTxn(true)}>+ Add transaction</Button>}
      >
        {economics.length === 0 ? (
          <p className="text-sm text-muted">No transactions recorded for this account yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[500px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule-soft">
                  <th scope="col" className="label py-2 pr-4 font-semibold">Currency</th>
                  <th scope="col" className="label py-2 pr-4 text-right font-semibold">Costs</th>
                  <th scope="col" className="label py-2 pr-4 text-right font-semibold">Cash in</th>
                  <th scope="col" className="label py-2 pr-4 text-right font-semibold">Net cash flow</th>
                  <th scope="col" className="label py-2 pr-4 text-right font-semibold">ROI</th>
                </tr>
              </thead>
              <tbody>
                {economics.map((row) => (
                  <tr key={row.currency}>
                    <td className="py-2 pr-4 font-mono text-ink">{row.currency}</td>
                    <td className="py-2 pr-4 text-right font-mono tabular text-danger">{row.costs.toFixed(2)}</td>
                    <td className="py-2 pr-4 text-right font-mono tabular text-success">{row.cashIn.toFixed(2)}</td>
                    <td className="py-2 pr-4 text-right font-mono tabular text-ink">{row.netCashFlow.toFixed(2)}</td>
                    <td className="py-2 pr-4 text-right font-mono tabular text-ink">{row.roi === null ? "—" : `${row.roi}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[0.8125rem] text-muted">
          <Link href={`/transactions?account=${account.id}`} className="hover:underline">See every transaction for this account →</Link>
        </p>
      </Panel>

      <Panel title="Recent trades" description="The latest 25 trades linked to this account.">
        {trades.length === 0 ? (
          <EmptyState title="No trades yet" description={tradeCount === 0 ? "Nothing is linked to this account yet." : undefined} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule-soft">
                  <th scope="col" className="label py-2 pr-4 font-semibold">Date</th>
                  <th scope="col" className="label py-2 pr-4 font-semibold">Instrument</th>
                  <th scope="col" className="label py-2 pr-4 font-semibold">Direction</th>
                  <th scope="col" className="label py-2 pr-4 text-right font-semibold">Net</th>
                  <th scope="col" className="label py-2 pr-4 text-right font-semibold">R</th>
                </tr>
              </thead>
              <tbody>
                {trades.map((t) => (
                  <tr key={t.id} className="border-b border-rule-soft">
                    <td className="py-2 pr-4 font-mono text-xs tabular text-ink-2">{t.tradeDate}</td>
                    <td className="py-2 pr-4">
                      <Link href={`/${t.assetClass}/trades/${t.id}`} className="text-ink hover:underline">
                        {t.instrument}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 capitalize text-ink-2">{t.direction}</td>
                    <td className={`py-2 pr-4 text-right font-mono tabular ${(t.net ?? 0) >= 0 ? "text-success" : "text-danger"}`}>{t.net === null ? "—" : money(t.net)}</td>
                    <td className="py-2 pr-4 text-right font-mono tabular text-ink">{t.r === null ? "—" : `${t.r}R`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {passing && currentPhase ? (
        <PassPhaseDialog account={account} phase={currentPhase} nextPending={phases.find((p) => p.position === currentPhase.position + 1) ?? null} templates={templates} onClose={() => setPassing(false)} onDone={() => { setPassing(false); router.refresh(); }} />
      ) : null}

      {failing && currentPhase ? (
        <FailPhaseDialog account={account} phase={currentPhase} onClose={() => setFailing(false)} onDone={() => { setFailing(false); router.refresh(); }} />
      ) : null}

      {addingPhase ? (
        <AddPhaseDialog accountId={account.id} templates={templates} onClose={() => setAddingPhase(false)} onDone={() => { setAddingPhase(false); router.refresh(); }} />
      ) : null}

      {editingRulesFor ? (
        <EditPhaseRulesDialog phase={phases.find((p) => p.id === editingRulesFor) ?? currentPhase!} onClose={() => setEditingRulesFor(null)} onDone={() => { setEditingRulesFor(null); router.refresh(); }} />
      ) : null}

      {addingSnapshot ? (
        <RecordSnapshotDialog accountId={account.id} phases={phases} currentPhaseId={currentPhase?.id ?? null} onClose={() => setAddingSnapshot(false)} onDone={() => { setAddingSnapshot(false); router.refresh(); }} />
      ) : null}

      {deletingSnapshot ? (
        <ConfirmDialog
          open
          onClose={() => setDeletingSnapshot(null)}
          title="Delete this reading?"
          confirmLabel="Delete"
          onConfirm={() => {
            startTransition(async () => {
              const res = await deleteSnapshotAction(deletingSnapshot);
              if (!res.ok) {
                toast.show(res.error, "error");
                return;
              }
              setDeletingSnapshot(null);
              router.refresh();
            });
          }}
        />
      ) : null}

      {addingTxn ? (
        <QuickTransactionDialog accountId={account.id} firmId={account.firmId} currency={account.currency} phases={phases} onClose={() => setAddingTxn(false)} onDone={() => { setAddingTxn(false); router.refresh(); }} />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          open
          onClose={() => setDeleting(false)}
          title={`Delete "${account.nickname}"?`}
          confirmLabel="Delete account"
          description={tradeCount > 0 ? undefined : "This cannot be undone."}
          onConfirm={() => {
            startTransition(async () => {
              const res = await deleteAccountAction(account.id);
              if (!res.ok) {
                toast.show(res.error, "error");
                setDeleting(false);
                return;
              }
              toast.show("Account deleted", "success");
              router.push("/accounts");
            });
          }}
        >
          {tradeCount > 0 ? <Notice tone="warning">This account has {tradeCount} trade(s) and cannot be deleted. Set its status to &quot;archived&quot; instead.</Notice> : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function StatTile({ label, value, tone }: { label: string; value: string; tone?: "success" | "danger" }) {
  return (
    <div className="bg-paper px-4 py-4">
      <p className="meta">{label}</p>
      <p className={`mt-2 font-mono text-2xl tabular ${tone === "success" ? "text-success" : tone === "danger" ? "text-danger" : "text-ink"}`}>{value}</p>
    </div>
  );
}

/* --------------------------------- Dialogs -------------------------------- */

function PassPhaseDialog({
  account,
  phase,
  nextPending,
  templates,
  onClose,
  onDone,
}: {
  account: AccountDetail["account"];
  phase: AccountDetail["phases"][number];
  nextPending: AccountDetail["phases"][number] | null;
  templates: RuleTemplateOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [endedOn, setEndedOn] = useState(new Date().toISOString().slice(0, 10));
  const [endingBalance, setEndingBalance] = useState(String(phase.startingBalance));
  const [nextStartingBalance, setNextStartingBalance] = useState(String(phase.startingBalance));
  const [newName, setNewName] = useState("Funded");
  const [newKind, setNewKind] = useState<(typeof PHASE_KINDS)[number]>("funded");
  const [newTemplateId, setNewTemplateId] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const live = useLiveIssues(validatePhaseEndForm({ endedOn, endingBalance }, { startingBalance: phase.startingBalance, rules: phase.rules, outcome: "pass", today: todayStr() }));

  function submit() {
    setError(null);
    if (!live.submit()) return;
    const tmpl = templates.find((t) => t.id === newTemplateId);
    startTransition(async () => {
      const res = await passPhaseAction(account.id, phase.id, {
        endedOn,
        endingBalance: Number(endingBalance) || 0,
        nextStartingBalance: nextStartingBalance === "" ? null : Number(nextStartingBalance),
        newPhase: nextPending ? null : { name: newName.trim() || "Next phase", kind: newKind, ruleTemplateId: newTemplateId || null, rules: tmpl?.rules ?? EMPTY_RULES },
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.show("Phase passed", "success");
      onDone();
    });
  }

  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title={`Pass "${phase.name}"`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>Pass phase</Button>
        </>
      }
    >
      <form id={formId} className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="End date" htmlFor={`${formId}-end`} error={live.message("endedOn", setEndedOn)}>
            <Input id={`${formId}-end`} type="date" value={endedOn} onChange={(e) => setEndedOn(e.target.value)} {...live.inputProps("endedOn")} data-autofocus required />
          </Field>
          <Field label="Ending balance" htmlFor={`${formId}-endbal`} error={live.message("endingBalance", setEndingBalance)}>
            <Input id={`${formId}-endbal`} type="number" step="any" value={endingBalance} onChange={(e) => setEndingBalance(e.target.value)} {...live.inputProps("endingBalance")} required />
          </Field>
        </div>
        <ErrorSummary issues={live.visible} labels={PHASE_END_FIELD_LABELS} fieldId={(key) => `${formId}-${key === "endedOn" ? "end" : "endbal"}`} />
        <Field label="Next phase's starting balance" htmlFor={`${formId}-nextbal`} hint="Defaults to this phase's own starting balance (challenges usually restart at the full size, not the ending balance).">
          <Input id={`${formId}-nextbal`} type="number" step="any" value={nextStartingBalance} onChange={(e) => setNextStartingBalance(e.target.value)} />
        </Field>
        {nextPending ? (
          <Notice tone="info">This will activate the next phase: &quot;{nextPending.name}&quot;.</Notice>
        ) : (
          <div className="space-y-3 border border-rule-soft p-3">
            <p className="label text-ink">No phase is waiting — add one to activate</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" htmlFor={`${formId}-nname`}>
                <Input id={`${formId}-nname`} value={newName} onChange={(e) => setNewName(e.target.value)} />
              </Field>
              <Field label="Kind" htmlFor={`${formId}-nkind`}>
                <Select id={`${formId}-nkind`} value={newKind} onChange={(e) => setNewKind(e.target.value as (typeof PHASE_KINDS)[number])}>
                  {PHASE_KINDS.map((k) => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Start from template" htmlFor={`${formId}-ntemplate`}>
              <Select id={`${formId}-ntemplate`} value={newTemplateId} onChange={(e) => setNewTemplateId(e.target.value)}>
                <option value="">None</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </Select>
            </Field>
          </div>
        )}
      </form>
    </Dialog>
  );
}

function FailPhaseDialog({ account, phase, onClose, onDone }: { account: AccountDetail["account"]; phase: AccountDetail["phases"][number]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const formId = useId();
  const [endedOn, setEndedOn] = useState(new Date().toISOString().slice(0, 10));
  const [endingBalance, setEndingBalance] = useState(String(phase.startingBalance));
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const live = useLiveIssues(validatePhaseEndForm({ endedOn, endingBalance }, { startingBalance: phase.startingBalance, rules: phase.rules, outcome: "fail", today: todayStr() }));

  function submit() {
    setError(null);
    if (!live.submit()) return;
    startTransition(async () => {
      const res = await failPhaseAction(account.id, phase.id, { endedOn, endingBalance: Number(endingBalance) || 0 });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.show("Phase failed", "success");
      onDone();
    });
  }

  return (
    <ConfirmDialog
      open
      onClose={() => !pending && onClose()}
      title={`Fail "${phase.name}"?`}
      confirmLabel="Fail phase"
      loading={pending}
      onConfirm={submit}
      description="This sets the account status to failed. It cannot be undone."
    >
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="End date" htmlFor={`${formId}-end`} error={live.message("endedOn", setEndedOn)}>
          <Input id={`${formId}-end`} type="date" value={endedOn} onChange={(e) => setEndedOn(e.target.value)} {...live.inputProps("endedOn")} />
        </Field>
        <Field label="Ending balance" htmlFor={`${formId}-endbal`} error={live.message("endingBalance", setEndingBalance)}>
          <Input id={`${formId}-endbal`} type="number" step="any" value={endingBalance} onChange={(e) => setEndingBalance(e.target.value)} {...live.inputProps("endingBalance")} />
        </Field>
      </div>
      <ErrorSummary issues={live.visible} labels={PHASE_END_FIELD_LABELS} fieldId={(key) => `${formId}-${key === "endedOn" ? "end" : "endbal"}`} />
    </ConfirmDialog>
  );
}

function AddPhaseDialog({ accountId, templates, onClose, onDone }: { accountId: string; templates: RuleTemplateOption[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const formId = useId();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<(typeof PHASE_KINDS)[number]>("evaluation");
  const [templateId, setTemplateId] = useState("");
  const [rules, setRules] = useState<PhaseRules>(EMPTY_RULES);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [rulesInvalid, setRulesInvalid] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);

  const live = useLiveIssues(validatePhaseNameForm({ name }));

  function submit() {
    setError(null);
    setAttemptedSubmit(true);
    if (!live.submit()) return;
    if (rulesInvalid) return;
    startTransition(async () => {
      const res = await addPhaseAction(accountId, { name: name.trim(), kind, ruleTemplateId: templateId || null, rules, activate: false });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.show("Phase added", "success");
      onDone();
    });
  }

  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title="Add phase"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>Add phase</Button>
        </>
      }
    >
      <form id={formId} className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor={`${formId}-name`} error={live.message("name", setName)}>
            <Input id={`${formId}-name`} value={name} onChange={(e) => setName(e.target.value)} {...live.inputProps("name")} data-autofocus required />
          </Field>
          <Field label="Kind" htmlFor={`${formId}-kind`}>
            <Select id={`${formId}-kind`} value={kind} onChange={(e) => setKind(e.target.value as (typeof PHASE_KINDS)[number])}>
              {PHASE_KINDS.map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Start from template" htmlFor={`${formId}-template`}>
          <Select
            id={`${formId}-template`}
            value={templateId}
            onChange={(e) => {
              setTemplateId(e.target.value);
              const t = templates.find((x) => x.id === e.target.value);
              if (t) setRules(t.rules);
            }}
          >
            <option value="">None — type rules below</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </Select>
        </Field>
        <RulesEditor value={rules} onChange={setRules} forceShowIssues={attemptedSubmit} onValidityChange={setRulesInvalid} />
      </form>
    </Dialog>
  );
}

function EditPhaseRulesDialog({ phase, onClose, onDone }: { phase: AccountDetail["phases"][number]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const formId = useId();
  const [rules, setRules] = useState<PhaseRules>(phase.rules);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [rulesInvalid, setRulesInvalid] = useState(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const editable = phase.status === "active" || phase.status === "pending";

  function submit() {
    setError(null);
    setAttemptedSubmit(true);
    if (rulesInvalid) return;
    startTransition(async () => {
      const res = await updatePhaseRulesAction(phase.id, rules);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.show("Rules saved", "success");
      onDone();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Rules for "${phase.name}"`}
      size="lg"
      description={editable ? "Editing here changes only this phase's own copy. The template it may have come from (if any) is unaffected." : "This phase is finished — its rules are shown for reference and are read-only."}
      footer={
        editable ? (
          <>
            <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button variant="primary" type="submit" form={formId} loading={pending}>Save rules</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>Close</Button>
        )
      }
    >
      {error ? <Notice tone="error">{error}</Notice> : null}
      <form id={formId} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <fieldset disabled={!editable}>
          <RulesEditor value={rules} onChange={setRules} forceShowIssues={attemptedSubmit} onValidityChange={setRulesInvalid} />
        </fieldset>
      </form>
    </Dialog>
  );
}

function RecordSnapshotDialog({
  accountId,
  phases,
  currentPhaseId,
  onClose,
  onDone,
}: {
  accountId: string;
  phases: AccountDetail["phases"];
  currentPhaseId: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [phaseId, setPhaseId] = useState(currentPhaseId ?? "");
  const [takenAt, setTakenAt] = useState(new Date().toISOString().slice(0, 16));
  const [balance, setBalance] = useState("");
  const [equity, setEquity] = useState("");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const live = useLiveIssues(validateSnapshotForm({ balance, equity, takenAt }, nowLocalStr()));

  function submit() {
    setError(null);
    if (!live.submit()) return;
    startTransition(async () => {
      const res = await recordSnapshotAction(accountId, {
        phaseId: phaseId || null,
        takenAt,
        balance: balance === "" ? null : Number(balance),
        equity: equity === "" ? null : Number(equity),
        note: note.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.show("Reading recorded", "success");
      onDone();
    });
  }

  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title="Record a balance/equity reading"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>Save reading</Button>
        </>
      }
    >
      <form id={formId} className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label="Phase" htmlFor={`${formId}-phase`}>
          <Select id={`${formId}-phase`} value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
            <option value="">Not tied to a phase</option>
            {phases.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Taken at" htmlFor={`${formId}-at`} error={live.message("takenAt", setTakenAt)}>
          <Input id={`${formId}-at`} type="datetime-local" value={takenAt} onChange={(e) => setTakenAt(e.target.value)} {...live.inputProps("takenAt")} data-autofocus required />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Balance" htmlFor={`${formId}-bal`} error={live.message("balance", setBalance)}>
            <Input id={`${formId}-bal`} type="number" step="any" value={balance} onChange={(e) => setBalance(e.target.value)} {...live.inputProps("balance")} />
          </Field>
          <Field label="Equity" htmlFor={`${formId}-eq`} error={live.message("equity", setEquity)}>
            <Input id={`${formId}-eq`} type="number" step="any" value={equity} onChange={(e) => setEquity(e.target.value)} {...live.inputProps("equity")} />
          </Field>
        </div>
        <ErrorSummary
          issues={live.visible}
          labels={SNAPSHOT_FIELD_LABELS}
          fieldId={(key) => `${formId}-${key === "takenAt" ? "at" : key === "balance" ? "bal" : "eq"}`}
        />
        <Field label="Note" htmlFor={`${formId}-note`}>
          <Textarea id={`${formId}-note`} value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        </Field>
      </form>
    </Dialog>
  );
}

function QuickTransactionDialog({
  accountId,
  firmId,
  currency,
  phases,
  onClose,
  onDone,
}: {
  accountId: string;
  firmId: string | null;
  currency: string;
  phases: AccountDetail["phases"];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [kind, setKind] = useState<TransactionKind>("fee");
  const [amount, setAmount] = useState("");
  const [curr, setCurr] = useState(currency);
  const [occurredOn, setOccurredOn] = useState(new Date().toISOString().slice(0, 10));
  const [phaseId, setPhaseId] = useState("");
  const [notes, setNotes] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const live = useLiveIssues(validateTransactionForm({ amount, currency: curr, occurredOn, payoutSplitPct: "", kind }, todayStr()));

  function submit() {
    setError(null);
    if (!live.submit()) return;
    const amt = Number(amount.trim().replace(/[,\s$€£₹]/g, ""));
    startTransition(async () => {
      const res = await createTransactionAction({
        firmId,
        accountId,
        phaseId: phaseId || null,
        kind,
        amount: amt,
        currency: curr.toUpperCase(),
        occurredOn,
        payoutSplitPct: null,
        receiptId: null,
        notes: notes.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.show("Transaction added", "success");
      onDone();
    });
  }

  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title="Add transaction"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>Add</Button>
        </>
      }
    >
      <form id={formId} className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind" htmlFor={`${formId}-kind`}>
            <Select id={`${formId}-kind`} value={kind} onChange={(e) => setKind(e.target.value as TransactionKind)}>
              {TRANSACTION_KINDS.map((k) => (
                <option key={k} value={k}>{TRANSACTION_KIND_LABELS[k]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Date" htmlFor={`${formId}-date`} error={live.message("occurredOn", setOccurredOn)}>
            <Input id={`${formId}-date`} type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} {...live.inputProps("occurredOn")} required />
          </Field>
          <Field label="Amount" htmlFor={`${formId}-amount`} error={live.message("amount", setAmount)}>
            <Input id={`${formId}-amount`} type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} {...live.inputProps("amount")} data-autofocus required />
          </Field>
          <Field label="Currency" htmlFor={`${formId}-currency`} error={live.message("currency", setCurr)}>
            <Input id={`${formId}-currency`} value={curr} maxLength={3} onChange={(e) => setCurr(e.target.value.toUpperCase())} {...live.inputProps("currency")} required />
          </Field>
          <Field label="Phase" htmlFor={`${formId}-phase`}>
            <Select id={`${formId}-phase`} value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
              <option value="">Not tied to a phase</option>
              {phases.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>
        </div>
        <ErrorSummary issues={live.visible} labels={TXN_FIELD_LABELS} fieldId={(key) => `${formId}-${key === "occurredOn" ? "date" : key}`} />
        <Field label="Notes" htmlFor={`${formId}-notes`}>
          <Textarea id={`${formId}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        </Field>
      </form>
    </Dialog>
  );
}
