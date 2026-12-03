"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import type { MediaItem } from "@/lib/media/service";
import { createTransactionAction, deleteTransactionAction, updateTransactionAction } from "@/lib/journal/actions/transactions";
import { validateTransactionForm, type TransactionFieldKey } from "@/lib/journal/account-subform-validation";
import { TRANSACTION_KIND_LABELS, TRANSACTION_KINDS, type TransactionKind } from "@/lib/journal/constants";
import type { EconomicsSummary } from "@/lib/journal/server/transactions";
import type { TransactionRow } from "@/lib/journal/server/transactions";
import { MediaPickerDialog } from "@/components/ui/media-picker";
import { useToast } from "@/components/ui/toast";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, Field, Input, Notice, Select, Textarea } from "@/components/ui/ui";

const TRANSACTION_FIELD_LABELS: Record<TransactionFieldKey, string> = {
  amount: "Amount",
  currency: "Currency",
  occurredOn: "Date",
  payoutSplitPct: "Payout split",
};

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

type Option = { id: string; label: string };

export type TransactionFilterValues = { firmId: string; accountId: string; kind: string; from: string; to: string };

export function TransactionManager({
  transactions,
  summary,
  firms,
  accounts,
  filter,
}: {
  transactions: TransactionRow[];
  summary: EconomicsSummary;
  firms: Option[];
  accounts: (Option & { currency: string })[];
  filter: TransactionFilterValues;
}) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<TransactionRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<TransactionRow | null>(null);
  const [, startTransition] = useTransition();

  function navigate(patch: Partial<TransactionFilterValues>) {
    const next = { ...filter, ...patch };
    const params = new URLSearchParams();
    if (next.firmId) params.set("firm", next.firmId);
    if (next.accountId) params.set("account", next.accountId);
    if (next.kind) params.set("kind", next.kind);
    if (next.from) params.set("from", next.from);
    if (next.to) params.set("to", next.to);
    const qs = params.toString();
    router.push(qs ? `/transactions?${qs}` : "/transactions");
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap gap-3">
          <Field label="Firm" className="w-44">
            <Select value={filter.firmId} onChange={(e) => navigate({ firmId: e.target.value })}>
              <option value="">All firms</option>
              {firms.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Account" className="w-44">
            <Select value={filter.accountId} onChange={(e) => navigate({ accountId: e.target.value })}>
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Kind" className="w-48">
            <Select value={filter.kind} onChange={(e) => navigate({ kind: e.target.value })}>
              <option value="">All kinds</option>
              {TRANSACTION_KINDS.map((k) => (
                <option key={k} value={k}>{TRANSACTION_KIND_LABELS[k]}</option>
              ))}
            </Select>
          </Field>
          <Field label="From" className="w-36">
            <Input type="date" value={filter.from} onChange={(e) => navigate({ from: e.target.value })} />
          </Field>
          <Field label="To" className="w-36">
            <Input type="date" value={filter.to} onChange={(e) => navigate({ to: e.target.value })} />
          </Field>
        </div>
        <Button variant="primary" onClick={() => setEditing("new")}>
          <span aria-hidden>+</span> Add transaction
        </Button>
      </div>

      <SummaryPanel summary={summary} />

      {transactions.length === 0 ? (
        <EmptyState title="No transactions" description="Purchases, resets, fees, refunds and payouts for your accounts will show up here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-y border-ink">
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Date</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Kind</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Firm / account</th>
                <th scope="col" className="label py-2.5 pr-4 text-right font-semibold">Amount</th>
                <th scope="col" className="label py-2.5 pr-4 font-semibold">Notes</th>
                <th scope="col" className="w-10 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t.id} className="border-b border-rule-soft align-top">
                  <td className="py-3 pr-4 font-mono text-xs tabular text-ink-2">{t.occurredOn}</td>
                  <td className="py-3 pr-4">
                    <Badge tone={t.kind.startsWith("payout") || t.kind === "refund" || t.kind === "other_income" ? "success" : "neutral"}>
                      {TRANSACTION_KIND_LABELS[t.kind]}
                    </Badge>
                  </td>
                  <td className="py-3 pr-4 text-ink-2">
                    {t.firmName ?? "—"}
                    {t.accountNickname ? ` · ${t.accountNickname}` : ""}
                    {t.phaseName ? ` · ${t.phaseName}` : ""}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono tabular text-ink">
                    {t.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {t.currency}
                    {t.payoutSplitPct !== null ? <span className="meta mt-0.5 block normal-case">{t.payoutSplitPct}% split</span> : null}
                  </td>
                  <td className="max-w-xs py-3 pr-4 text-ink-2">
                    <p className="line-clamp-2">{t.notes || "—"}</p>
                    {t.receiptUrl ? (
                      <a href={t.receiptUrl} target="_blank" rel="noopener noreferrer" className="text-[0.8125rem] text-accent hover:underline">
                        Receipt
                      </a>
                    ) : null}
                  </td>
                  <td className="py-3 text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(t)}>Edit</Button>
                      <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDeleting(t)}>Delete</Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing ? (
        <TransactionFormDialog
          key={editing === "new" ? "new" : editing.id}
          initial={editing === "new" ? null : editing}
          firms={firms}
          accounts={accounts}
          onClose={() => setEditing(null)}
          onSaved={() => {
            toast.show(editing === "new" ? "Transaction added" : "Transaction saved", "success");
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          open
          onClose={() => setDeleting(null)}
          title="Delete this transaction?"
          confirmLabel="Delete"
          description="This cannot be undone."
          onConfirm={() => {
            startTransition(async () => {
              const res = await deleteTransactionAction(deleting.id);
              if (!res.ok) {
                toast.show(res.error, "error");
                return;
              }
              toast.show("Transaction deleted", "success");
              setDeleting(null);
              router.refresh();
            });
          }}
        />
      ) : null}
    </div>
  );
}

function SummaryPanel({ summary }: { summary: EconomicsSummary }) {
  if (!summary.byCurrency.length) return null;
  return (
    <div className="border border-rule-soft">
      <div className="border-b border-rule-soft px-4 py-2.5">
        <h2 className="label text-ink">Economics</h2>
      </div>
      <div className="overflow-x-auto p-4">
        <table className="w-full min-w-[700px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-rule-soft">
              <th scope="col" className="label py-2 pr-4 font-semibold">Currency</th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">Costs</th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">Cash in</th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">Net cash flow</th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">ROI</th>
              <th scope="col" className="label py-2 pr-4 text-right font-semibold">Payouts pending</th>
            </tr>
          </thead>
          <tbody>
            {summary.byCurrency.map((row) => (
              <tr key={row.currency} className="border-b border-rule-soft">
                <td className="py-2 pr-4 font-mono text-ink">{row.currency}</td>
                <td className="py-2 pr-4 text-right font-mono tabular text-danger">{row.costs.toFixed(2)}</td>
                <td className="py-2 pr-4 text-right font-mono tabular text-success">{row.cashIn.toFixed(2)}</td>
                <td className={`py-2 pr-4 text-right font-mono tabular ${row.netCashFlow >= 0 ? "text-success" : "text-danger"}`}>{row.netCashFlow.toFixed(2)}</td>
                <td className="py-2 pr-4 text-right font-mono tabular text-ink">{row.roi === null ? "—" : `${row.roi}%`}</td>
                <td className="py-2 pr-4 text-right font-mono tabular text-ink-2">
                  {(row.payoutsRequested + row.payoutsApproved).toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {summary.combined ? (
        <div className="border-t border-rule-soft px-4 py-3 text-sm">
          <p className="text-ink">
            Combined net cash flow:{" "}
            <span className="font-mono tabular">
              {summary.combined.total === null || summary.combined.missing.length ? "—" : summary.combined.total.toFixed(2)} {summary.combined.currency}
            </span>
          </p>
          <p className="mt-1 text-[0.8125rem] text-muted">{summary.combined.method}</p>
          {summary.combined.missing.length ? (
            <p className="mt-1 text-[0.8125rem] text-danger">
              Not converted: {summary.combined.missing.join(", ")} (no manual exchange rate), so there is no combined total; each currency is listed above on its own. Add a rate on the
              Journal settings page.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function TransactionFormDialog({
  initial,
  firms,
  accounts,
  onClose,
  onSaved,
}: {
  initial: TransactionRow | null;
  firms: Option[];
  accounts: (Option & { currency: string })[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [firmId, setFirmId] = useState(initial?.firmId ?? "");
  const [accountId, setAccountId] = useState(initial?.accountId ?? "");
  const [kind, setKind] = useState<TransactionKind>(initial?.kind ?? "purchase");
  const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
  const [currency, setCurrency] = useState(initial?.currency ?? (accounts.find((a) => a.id === accountId)?.currency ?? "USD"));
  const [occurredOn, setOccurredOn] = useState(initial?.occurredOn ?? new Date().toISOString().slice(0, 10));
  const [payoutSplitPct, setPayoutSplitPct] = useState(initial?.payoutSplitPct !== null && initial?.payoutSplitPct !== undefined ? String(initial.payoutSplitPct) : "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [receiptId, setReceiptId] = useState<string | null>(initial?.receiptId ?? null);
  const [receiptUrl, setReceiptUrl] = useState<string | null>(initial?.receiptUrl ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [serverError, setServerError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const issues = validateTransactionForm({ amount, currency, occurredOn, payoutSplitPct, kind }, todayStr());
  const live = useLiveIssues(issues);

  function submit() {
    setServerError(null);
    if (!live.submit()) return;
    const amt = Number(amount.trim().replace(/[,\s$€£₹]/g, ""));
    const values = {
      firmId: firmId || null,
      accountId: accountId || null,
      phaseId: null,
      kind,
      amount: amt,
      currency: currency.toUpperCase(),
      occurredOn,
      payoutSplitPct: payoutSplitPct === "" ? null : Number(payoutSplitPct),
      receiptId,
      notes: notes.trim(),
    };
    startTransition(async () => {
      const res = initial ? await updateTransactionAction(initial.id, values) : await createTransactionAction(values);
      if (!res.ok) {
        setServerError({ field: res.field, message: res.error });
        if (!res.field) toast.show(res.error, "error");
        return;
      }
      onSaved();
    });
  }

  return (
    <Dialog
      open
      onClose={() => !pending && onClose()}
      title={initial ? "Edit transaction" : "Add transaction"}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={pending}>{initial ? "Save changes" : "Add transaction"}</Button>
        </>
      }
    >
      <form id={formId} className="space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {serverError && !serverError.field ? <Notice tone="error">{serverError.message}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind" htmlFor={`${formId}-kind`}>
            <Select id={`${formId}-kind`} value={kind} onChange={(e) => setKind(e.target.value as TransactionKind)}>
              {TRANSACTION_KINDS.map((k) => (
                <option key={k} value={k}>{TRANSACTION_KIND_LABELS[k]}</option>
              ))}
            </Select>
          </Field>
          <Field label="Date" htmlFor={`${formId}-date`} error={serverError?.field === "occurredOn" ? serverError.message : live.message("occurredOn", setOccurredOn)}>
            <Input id={`${formId}-date`} type="date" value={occurredOn} onChange={(e) => setOccurredOn(e.target.value)} {...live.inputProps("occurredOn")} required />
          </Field>
          <Field label="Firm" htmlFor={`${formId}-firm`}>
            <Select id={`${formId}-firm`} value={firmId} onChange={(e) => setFirmId(e.target.value)}>
              <option value="">None</option>
              {firms.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Account" htmlFor={`${formId}-account`}>
            <Select
              id={`${formId}-account`}
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                const acc = accounts.find((a) => a.id === e.target.value);
                if (acc && !initial) setCurrency(acc.currency);
              }}
            >
              <option value="">None</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Amount" htmlFor={`${formId}-amount`} error={serverError?.field === "amount" ? serverError.message : live.message("amount", setAmount)}>
            <Input id={`${formId}-amount`} type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} {...live.inputProps("amount")} required data-autofocus />
          </Field>
          <Field label="Currency" htmlFor={`${formId}-currency`} error={serverError?.field === "currency" ? serverError.message : live.message("currency", setCurrency)}>
            <Input id={`${formId}-currency`} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} {...live.inputProps("currency")} required />
          </Field>
          {kind.startsWith("payout") ? (
            <Field
              label="Payout split (%)"
              htmlFor={`${formId}-split`}
              hint="Your share of the payout, if the firm takes a cut."
              error={serverError?.field === "payoutSplitPct" ? serverError.message : live.message("payoutSplitPct", setPayoutSplitPct)}
            >
              <Input id={`${formId}-split`} type="number" min={0} max={100} value={payoutSplitPct} onChange={(e) => setPayoutSplitPct(e.target.value)} {...live.inputProps("payoutSplitPct")} />
            </Field>
          ) : null}
        </div>
        <ErrorSummary issues={live.visible} labels={TRANSACTION_FIELD_LABELS} fieldId={(key) => `${formId}-${key === "occurredOn" ? "date" : key === "payoutSplitPct" ? "split" : key}`} />
        <Field label="Notes" htmlFor={`${formId}-notes`}>
          <Textarea id={`${formId}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        </Field>
        <Field label="Receipt" hint="Private to this list, but like any media library file it is reachable by anyone with its exact URL.">
          <div className="flex items-center gap-3">
            {receiptUrl ? <a href={receiptUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-accent hover:underline">View current receipt</a> : <span className="text-sm text-muted">No receipt attached</span>}
            <Button type="button" variant="secondary" size="sm" onClick={() => setPickerOpen(true)}>Choose image</Button>
            {receiptId ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => { setReceiptId(null); setReceiptUrl(null); }}>Remove</Button>
            ) : null}
          </div>
        </Field>
      </form>
      <MediaPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(items: MediaItem[]) => {
          const item = items[0];
          if (item) {
            setReceiptId(item.id);
            setReceiptUrl(item.url);
          }
        }}
        title="Choose a receipt image"
      />
    </Dialog>
  );
}
