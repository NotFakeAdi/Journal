"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import {
  createCryptoInstrumentAction,
  createForexInstrumentAction,
  deleteCryptoInstrumentAction,
  deleteForexInstrumentAction,
  setCryptoInstrumentActiveAction,
  setForexInstrumentActiveAction,
  updateCryptoInstrumentAction,
  updateForexInstrumentAction,
} from "@/lib/journal/actions/instruments";
import { CONTRACT_TYPES, CRYPTO_MARKET_TYPES, FOREX_PAIR_PRESETS, MARKET_TYPE_LABELS, QUANTITY_UNITS } from "@/lib/journal/constants";
import {
  CRYPTO_FIELD_LABELS,
  FOREX_FIELD_LABELS,
  parseForexSymbol,
  validateCryptoInstrumentForm,
  validateForexPairForm,
  type CryptoFieldKey,
  type ForexFieldKey,
} from "@/lib/journal/config-validation";
import { recalculateOpenTradesForInstrumentAction } from "@/lib/journal/actions/trades";
import type { FieldIssue } from "@/lib/journal/account-validation";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Checkbox, ConfirmDialog, Dialog, Field, Input, Panel, Select } from "@/components/ui/ui";
import { ErrorSummary, IssueText, useLiveIssues } from "@/components/ui/field-issues";

type Instrument = {
  id: string;
  assetClass: "forex" | "crypto";
  symbol: string;
  displayName: string;
  baseAsset: string;
  quoteCurrency: string;
  marketType: string;
  contractType: string;
  settlementCurrency: string;
  contractSize: number;
  tickSize: number | null;
  pipSize: number | null;
  pricePrecision: number;
  quantityPrecision: number;
  minQuantity: number | null;
  quantityUnit: string;
  makerFeeRate: number | null;
  takerFeeRate: number | null;
  commissionPerLot: number | null;
  marginRate: number | null;
  notes: string;
  active: boolean;
};

export function InstrumentManager({ forex, crypto }: { forex: Instrument[] | Instrument | null; crypto: Instrument[] }) {
  const forexList = Array.isArray(forex) ? forex : forex ? [forex] : [];
  return (
    <div className="space-y-8">
      <ForexInstrumentPanel instruments={forexList} />
      <CryptoInstrumentPanel instruments={crypto} />
    </div>
  );
}

const STANDARD_LOT = 100_000;

type ForexForm = {
  symbol: string;
  displayName: string;
  baseAsset: string;
  quoteCurrency: string;
  contractSize: string;
  pipSize: string;
  tickSize: string;
  pricePrecision: string;
  quantityPrecision: string;
  minQuantity: string;
  commissionPerLot: string;
  notes: string;
  active: boolean;
};

const blankForex: ForexForm = {
  symbol: "",
  displayName: "",
  baseAsset: "",
  quoteCurrency: "",
  contractSize: String(STANDARD_LOT),
  pipSize: "0.0001",
  tickSize: "",
  pricePrecision: "5",
  quantityPrecision: "2",
  minQuantity: "0.01",
  commissionPerLot: "",
  notes: "",
  active: true,
};

/** Standard spec for a pair: pip 0.01 and 3 decimals for JPY-quoted pairs, else 0.0001 and 5. */
function presetForm(base: string, quote: string): Partial<ForexForm> {
  const jpy = quote.toUpperCase() === "JPY";
  return {
    symbol: `${base}${quote}`.toUpperCase(),
    displayName: `${base.toUpperCase()}/${quote.toUpperCase()}`,
    baseAsset: base.toUpperCase(),
    quoteCurrency: quote.toUpperCase(),
    contractSize: String(STANDARD_LOT),
    pipSize: jpy ? "0.01" : "0.0001",
    tickSize: jpy ? "0.001" : "0.00001",
    pricePrecision: jpy ? "3" : "5",
  };
}

function ForexInstrumentPanel({ instruments }: { instruments: Instrument[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<Instrument | "new" | null>(null);
  const [deleting, setDeleting] = useState<Instrument | null>(null);
  const [pending, startPending] = useTransition();

  function toggleActive(i: Instrument) {
    startPending(async () => {
      const res = await setForexInstrumentActiveAction(i.id, !i.active);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show(i.active ? `${i.symbol} deactivated` : `${i.symbol} reactivated`, "success");
      router.refresh();
    });
  }

  function remove(id: string) {
    startPending(async () => {
      const res = await deleteForexInstrumentAction(id);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Deleted", "success");
      setDeleting(null);
      router.refresh();
    });
  }

  return (
    <Panel
      title="Forex pairs"
      description="Every spot-FX pair you trade. P&L is worked out in the quote currency and converted to the account currency without guessing: no conversion when the account is in the quote currency, the trade's own price when it is in the base currency, otherwise a rate you enter on the trade."
      actions={
        <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
          + Add pair
        </Button>
      }
    >
      {instruments.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule-soft">
                <th scope="col" className="label py-2">Pair</th>
                <th scope="col" className="label py-2">Lot size</th>
                <th scope="col" className="label py-2">Pip</th>
                <th scope="col" className="label py-2">Decimals</th>
                <th scope="col" className="label py-2">Commission / lot</th>
                <th scope="col" className="label py-2">Status</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {instruments.map((i) => (
                <tr key={i.id} className="border-b border-rule-soft">
                  <td className="py-2.5">
                    <span className="font-medium">{i.symbol}</span>
                    <span className="meta ml-2 normal-case">
                      {i.baseAsset}/{i.quoteCurrency}
                    </span>
                  </td>
                  <td className="py-2.5 tabular">{i.contractSize.toLocaleString("en-US")}</td>
                  <td className="py-2.5 tabular">{i.pipSize ?? "—"}</td>
                  <td className="py-2.5 tabular">{i.pricePrecision}</td>
                  <td className="py-2.5 tabular">{i.commissionPerLot != null ? i.commissionPerLot : "—"}</td>
                  <td className="py-2.5">
                    <Badge tone={i.active ? "success" : "archived"}>{i.active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(i)}>
                        Edit
                      </Button>
                      <RecalculateOpenTrades instrument={i} />
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => toggleActive(i)}>
                        {i.active ? "Deactivate" : "Reactivate"}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeleting(i)}>
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">No Forex pairs yet. Add the pairs you trade; presets fill in the standard spec.</p>
      )}

      {editing ? (
        <ForexInstrumentDialog instrument={editing === "new" ? null : editing} existing={instruments.map((i) => i.symbol)} onClose={() => setEditing(null)} />
      ) : null}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove(deleting.id)}
        title={`Delete “${deleting?.symbol}”?`}
        description="Only possible when no trade uses this pair; otherwise deactivate it. This cannot be undone."
        confirmLabel="Delete pair"
        loading={pending}
      />
    </Panel>
  );
}

function ForexInstrumentDialog({ instrument, existing, onClose }: { instrument: Instrument | null; existing: string[]; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const formId = useId();
  const [pending, startPending] = useTransition();
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [form, setForm] = useState<ForexForm>(() =>
    instrument
      ? {
          symbol: instrument.symbol,
          displayName: instrument.displayName,
          baseAsset: instrument.baseAsset,
          quoteCurrency: instrument.quoteCurrency,
          contractSize: String(instrument.contractSize),
          pipSize: instrument.pipSize != null ? String(instrument.pipSize) : "",
          tickSize: instrument.tickSize != null ? String(instrument.tickSize) : "",
          pricePrecision: String(instrument.pricePrecision),
          quantityPrecision: String(instrument.quantityPrecision),
          minQuantity: instrument.minQuantity != null ? String(instrument.minQuantity) : "",
          commissionPerLot: instrument.commissionPerLot != null ? String(instrument.commissionPerLot) : "",
          notes: instrument.notes,
          active: instrument.active,
        }
      : blankForex,
  );
  const set = (patch: Partial<ForexForm>) => setForm((f) => ({ ...f, ...patch }));
  const fieldId = (key: string) => `${formId}-${key}`;
  const available = FOREX_PAIR_PRESETS.filter((p) => !existing.includes(p.symbol));
  const otherSymbols = existing.filter((s) => s.toUpperCase() !== instrument?.symbol.toUpperCase());
  const live = useLiveIssues(validateForexPairForm(form, otherSymbols));
  const fieldError = (field: ForexFieldKey) => (error?.field === field ? error.message : live.message(field, (v) => applySuggestion(field, v)));

  function applySuggestion(field: ForexFieldKey, value: string) {
    if (field === "symbol") {
      const parsed = parseForexSymbol(value);
      set(parsed ? { symbol: parsed.symbol, baseAsset: parsed.base, quoteCurrency: parsed.quote } : { symbol: value });
      return;
    }
    set({ [field]: value } as Partial<ForexForm>);
  }

  function save() {
    setError(null);
    if (!live.submit()) return;
    const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
    const payload = {
      symbol: form.symbol,
      displayName: form.displayName,
      baseAsset: form.baseAsset,
      quoteCurrency: form.quoteCurrency,
      contractSize: Number(form.contractSize),
      pipSize: Number(form.pipSize),
      tickSize: numOrNull(form.tickSize),
      pricePrecision: Number(form.pricePrecision),
      quantityPrecision: Number(form.quantityPrecision),
      minQuantity: numOrNull(form.minQuantity),
      commissionPerLot: numOrNull(form.commissionPerLot),
      notes: form.notes,
      active: form.active,
    };
    startPending(async () => {
      const res = instrument ? await updateForexInstrumentAction(instrument.id, payload) : await createForexInstrumentAction(payload);
      if (!res.ok) {
        setError({ message: res.error, field: res.field });
        if (!res.field) toast.show(res.error, "error");
        return;
      }
      toast.show(instrument ? `${form.symbol.toUpperCase()} saved` : `${form.symbol.toUpperCase()} added`, "success");
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={instrument ? `Edit ${instrument.symbol}` : "Add a Forex pair"}
      description={instrument ? "Saved trades keep the spec they were saved with; changes apply to trades saved from now on." : undefined}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {error && !error.field ? <p className="mb-4 text-sm text-danger" role="alert">{error.message}</p> : null}
      {Object.keys(live.visible).length ? (
        <div className="mb-4">
          <ErrorSummary issues={live.visible} labels={FOREX_FIELD_LABELS} fieldId={fieldId} />
        </div>
      ) : null}
      {!instrument && available.length ? (
        <div className="mb-5">
          <p className="label mb-2">Presets</p>
          <div className="flex flex-wrap gap-1.5">
            {available.map((p) => (
              <button
                key={p.symbol}
                type="button"
                onClick={() => set(presetForm(p.base, p.quote))}
                className={`border px-2 py-1 font-mono text-xs transition-colors ${form.symbol === p.symbol ? "border-ink bg-ink text-paper" : "border-rule-soft hover:border-ink"}`}
              >
                {p.symbol}
              </button>
            ))}
          </div>
          <p className="meta mt-2 normal-case">Standard 100,000-unit lots. Change anything that differs at your broker.</p>
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Base currency" htmlFor={fieldId("baseAsset")} error={fieldError("baseAsset")}>
          <Input
            id={fieldId("baseAsset")}
            data-autofocus
            value={form.baseAsset}
            maxLength={3}
            className="font-mono uppercase"
            onChange={(e) => {
              const base = e.target.value.toUpperCase();
              set({ baseAsset: base, symbol: `${base}${form.quoteCurrency}` });
            }}
            {...live.inputProps("baseAsset")}
          />
        </Field>
        <Field label="Quote currency" htmlFor={fieldId("quoteCurrency")} hint="P&L is worked out in this currency." error={fieldError("quoteCurrency")}>
          <Input
            id={fieldId("quoteCurrency")}
            value={form.quoteCurrency}
            maxLength={3}
            className="font-mono uppercase"
            onChange={(e) => {
              const quote = e.target.value.toUpperCase();
              set({ quoteCurrency: quote, symbol: `${form.baseAsset}${quote}`, ...(quote.length === 3 && !instrument ? { pipSize: quote === "JPY" ? "0.01" : "0.0001", pricePrecision: quote === "JPY" ? "3" : "5" } : {}) });
            }}
            {...live.inputProps("quoteCurrency")}
          />
        </Field>
        <Field label="Symbol" htmlFor={fieldId("symbol")} hint="As your broker spells it without suffixes — eur/usd, EUR-USD and eurusd all work." error={fieldError("symbol")}>
          <Input
            id={fieldId("symbol")}
            value={form.symbol}
            maxLength={9}
            className="font-mono uppercase"
            onChange={(e) => {
              const raw = e.target.value.toUpperCase();
              const parsed = parseForexSymbol(raw);
              set(parsed ? { symbol: parsed.symbol, baseAsset: parsed.base, quoteCurrency: parsed.quote } : { symbol: raw });
            }}
            {...live.inputProps("symbol")}
          />
        </Field>
        <Field label="Display name" htmlFor={fieldId("displayName")}>
          <Input id={fieldId("displayName")} value={form.displayName} onChange={(e) => set({ displayName: e.target.value })} placeholder={form.baseAsset && form.quoteCurrency ? `${form.baseAsset}/${form.quoteCurrency}` : undefined} />
        </Field>
        <Field label="Contract size" htmlFor={fieldId("contractSize")} hint="Units of the base currency per standard lot." error={fieldError("contractSize")}>
          <Input id={fieldId("contractSize")} inputMode="decimal" value={form.contractSize} onChange={(e) => set({ contractSize: e.target.value })} {...live.inputProps("contractSize")} />
        </Field>
        <Field label="Pip size" htmlFor={fieldId("pipSize")} hint="0.0001 for most pairs, 0.01 for JPY-quoted pairs." error={fieldError("pipSize")}>
          <Input id={fieldId("pipSize")} inputMode="decimal" value={form.pipSize} onChange={(e) => set({ pipSize: e.target.value })} {...live.inputProps("pipSize")} />
        </Field>
        <Field label="Tick size" htmlFor={fieldId("tickSize")} hint="Smallest price step (optional)." error={fieldError("tickSize")}>
          <Input id={fieldId("tickSize")} inputMode="decimal" value={form.tickSize} onChange={(e) => set({ tickSize: e.target.value })} {...live.inputProps("tickSize")} />
        </Field>
        <Field label="Price decimals" htmlFor={fieldId("pricePrecision")} error={fieldError("pricePrecision")}>
          <Input id={fieldId("pricePrecision")} inputMode="numeric" value={form.pricePrecision} onChange={(e) => set({ pricePrecision: e.target.value })} {...live.inputProps("pricePrecision")} />
        </Field>
        <Field label="Lot decimals" htmlFor={fieldId("quantityPrecision")} error={fieldError("quantityPrecision")}>
          <Input id={fieldId("quantityPrecision")} inputMode="numeric" value={form.quantityPrecision} onChange={(e) => set({ quantityPrecision: e.target.value })} {...live.inputProps("quantityPrecision")} />
        </Field>
        <Field label="Minimum size (lots)" htmlFor={fieldId("minQuantity")} error={fieldError("minQuantity")}>
          <Input id={fieldId("minQuantity")} inputMode="decimal" value={form.minQuantity} onChange={(e) => set({ minQuantity: e.target.value })} {...live.inputProps("minQuantity")} />
        </Field>
        <Field label="Commission per lot" htmlFor={fieldId("commissionPerLot")} hint="Round-turn, in the account currency. Prefills new trades." error={fieldError("commissionPerLot")}>
          <Input id={fieldId("commissionPerLot")} inputMode="decimal" value={form.commissionPerLot} onChange={(e) => set({ commissionPerLot: e.target.value })} {...live.inputProps("commissionPerLot")} />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Notes">
          <Input value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
      <div className="mt-4">
        <Checkbox label="Active" description="Inactive pairs can't be picked for new trades or matched by imports." checked={form.active} onChange={(e) => set({ active: e.target.checked })} />
      </div>
    </Dialog>
  );
}

const blankCrypto = {
  symbol: "",
  displayName: "",
  baseAsset: "",
  quoteCurrency: "",
  marketType: "perpetual" as string,
  contractType: "linear" as "linear" | "inverse",
  settlementCurrency: "",
  contractSize: "1",
  tickSize: "",
  pricePrecision: "2",
  quantityPrecision: "3",
  minQuantity: "",
  quantityUnit: "coins" as string,
  makerFeeRate: "",
  takerFeeRate: "",
  marginRate: "",
  notes: "",
  active: true,
};

/**
 * Amber (saving is allowed): a coin-sized instrument's quantity is already in
 * coins, so its contract size must be 1. Any other value scales every margin,
 * notional and risk figure by that factor.
 */
export function coinContractSizeIssue(form: { quantityUnit: string; contractSize: string }): FieldIssue | null {
  const size = Number(form.contractSize);
  if (form.quantityUnit !== "coins" || !form.contractSize.trim() || !Number.isFinite(size) || size <= 0 || size === 1) return null;
  const factor = 1 / size;
  const scale = factor >= 1 ? `${Number(factor.toPrecision(6)).toLocaleString("en-US")}× too small` : `${Number(size.toPrecision(6)).toLocaleString("en-US")}× too large`;
  return {
    severity: "warning",
    message: `A coin-sized instrument should have contract size 1; with ${form.contractSize.trim()} every margin, notional and risk figure is ${scale}.`,
    suggestion: { label: "Set to 1", value: "1" },
  };
}

/** Owner action on one instrument: re-save its open trades with the current contract size. Closed trades are left alone. */
function RecalculateOpenTrades({ instrument }: { instrument: Instrument }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  function run() {
    start(async () => {
      const res = await recalculateOpenTradesForInstrumentAction(instrument.id);
      setOpen(false);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      const r = res.data;
      toast.show(
        r.openTrades
          ? `${r.symbol}: ${r.changed} of ${r.openTrades} open trade(s) changed with contract size ${r.contractSize}.${r.rederivedFromValue ? ` ${r.rederivedFromValue} entered by value (e.g. in USD) kept the same position value.` : ""} ${r.closedUntouched} closed/cancelled left as saved.`
          : `${r.symbol} has no open trades; nothing to recalculate. ${r.closedUntouched} closed/cancelled left as saved.`,
        "success",
      );
      router.refresh();
    });
  }
  return (
    <>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(true)} title="Recalculate open trades with the new contract size">
        Recalculate open trades
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={run}
        tone="primary"
        loading={pending}
        title={`Recalculate open ${instrument.symbol} trades with the new contract size?`}
        description={`Every OPEN trade of ${instrument.symbol} is re-saved with the instrument's current contract size (${instrument.contractSize}): risk, risk %, planned R:R and margin are recomputed; fees already saved stay as they are. Closed and cancelled trades are never changed. All open trades are updated together, or none.`}
        confirmLabel="Recalculate open trades"
      />
    </>
  );
}

function CryptoInstrumentPanel({ instruments }: { instruments: Instrument[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<Instrument | "new" | null>(null);
  const [deleting, setDeleting] = useState<Instrument | null>(null);
  const [pending, startPending] = useTransition();

  function remove(id: string) {
    startPending(async () => {
      const res = await deleteCryptoInstrumentAction(id);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Deleted", "success");
      setDeleting(null);
      router.refresh();
    });
  }

  function toggleActive(id: string, active: boolean) {
    startPending(async () => {
      const res = await setCryptoInstrumentActiveAction(id, active);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      router.refresh();
    });
  }

  return (
    <Panel
      title="Crypto instruments"
      actions={
        <Button variant="primary" size="sm" onClick={() => setEditing("new")}>
          + Add instrument
        </Button>
      }
    >
      {instruments.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule-soft">
                <th scope="col" className="label py-2">Symbol</th>
                <th scope="col" className="label py-2">Market</th>
                <th scope="col" className="label py-2">Contract</th>
                <th scope="col" className="label py-2">Settles</th>
                <th scope="col" className="label py-2">Fees (mkr/tkr)</th>
                <th scope="col" className="label py-2">Status</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {instruments.map((i) => (
                <tr key={i.id} className="border-b border-rule-soft">
                  <td className="py-2.5">
                    {i.symbol}
                    {coinContractSizeIssue({ quantityUnit: i.quantityUnit, contractSize: String(i.contractSize) }) ? (
                      <button type="button" onClick={() => setEditing(i)} className="meta mt-0.5 block text-left normal-case tracking-normal text-warning hover:underline">
                        △ Contract size {i.contractSize} on a coin-sized instrument: fix…
                      </button>
                    ) : null}
                  </td>
                  <td className="py-2.5">{MARKET_TYPE_LABELS[i.marketType] ?? i.marketType}</td>
                  <td className="py-2.5 capitalize">{i.contractType}</td>
                  <td className="py-2.5">{i.settlementCurrency}</td>
                  <td className="py-2.5 tabular">
                    {i.makerFeeRate != null ? `${(i.makerFeeRate * 100).toFixed(3)}%` : "—"} / {i.takerFeeRate != null ? `${(i.takerFeeRate * 100).toFixed(3)}%` : "—"}
                  </td>
                  <td className="py-2.5">
                    <Badge tone={i.active ? "success" : "archived"}>{i.active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(i)}>
                        Edit
                      </Button>
                      <RecalculateOpenTrades instrument={i} />
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => toggleActive(i.id, !i.active)}>
                        {i.active ? "Deactivate" : "Reactivate"}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeleting(i)}>
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">No crypto instruments yet.</p>
      )}

      {editing ? <CryptoInstrumentDialog instrument={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove(deleting.id)}
        title={`Delete “${deleting?.symbol}”?`}
        description="Only possible when no trade uses this instrument. This cannot be undone."
        confirmLabel="Delete instrument"
        loading={pending}
      />
    </Panel>
  );
}

function CryptoInstrumentDialog({ instrument, onClose }: { instrument: Instrument | null; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const formId = useId();
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [form, setForm] = useState(
    instrument
      ? {
          symbol: instrument.symbol,
          displayName: instrument.displayName,
          baseAsset: instrument.baseAsset,
          quoteCurrency: instrument.quoteCurrency,
          marketType: instrument.marketType,
          contractType: instrument.contractType as "linear" | "inverse",
          settlementCurrency: instrument.settlementCurrency,
          contractSize: String(instrument.contractSize),
          tickSize: instrument.tickSize != null ? String(instrument.tickSize) : "",
          pricePrecision: String(instrument.pricePrecision),
          quantityPrecision: String(instrument.quantityPrecision),
          minQuantity: instrument.minQuantity != null ? String(instrument.minQuantity) : "",
          quantityUnit: instrument.quantityUnit,
          // Stored, and edited here, as fractions: 0.0005 = 0.05%.
          makerFeeRate: instrument.makerFeeRate != null ? String(instrument.makerFeeRate) : "",
          takerFeeRate: instrument.takerFeeRate != null ? String(instrument.takerFeeRate) : "",
          marginRate: instrument.marginRate != null ? String(instrument.marginRate) : "",
          notes: instrument.notes,
          active: instrument.active,
        }
      : blankCrypto,
  );
  const [pending, startPending] = useTransition();
  const fieldId = (key: string) => `${formId}-${key}`;
  const baseIssues = validateCryptoInstrumentForm(form);
  const coinWarning = baseIssues.contractSize ? null : coinContractSizeIssue(form);
  const live = useLiveIssues(coinWarning ? { ...baseIssues, contractSize: coinWarning } : baseIssues);
  const applyFix = (field: CryptoFieldKey) => (v: string) => setForm((f) => ({ ...f, [field]: v }));
  const fieldError = (field: CryptoFieldKey) =>
    error?.field === field
      ? error.message
      : (live.message(field, applyFix(field)) ??
        // An existing instrument opened with a wrong size shows the warning straight away, not only after typing.
        (field === "contractSize" && coinWarning ? <IssueText issue={coinWarning} onApply={applyFix("contractSize")} /> : null));

  const contractHint =
    form.contractType === "inverse" ? "USD value per contract for inverse contracts." : "Units of the base asset per contract for linear contracts.";

  function save() {
    setError(null);
    if (!live.submit()) return;
    startPending(async () => {
      const payload = {
        symbol: form.symbol,
        displayName: form.displayName,
        baseAsset: form.baseAsset,
        quoteCurrency: form.quoteCurrency,
        marketType: form.marketType as (typeof CRYPTO_MARKET_TYPES)[number],
        contractType: form.contractType,
        settlementCurrency: form.settlementCurrency,
        contractSize: Number(form.contractSize),
        tickSize: form.tickSize ? Number(form.tickSize) : null,
        pricePrecision: Number(form.pricePrecision),
        quantityPrecision: Number(form.quantityPrecision),
        minQuantity: form.minQuantity ? Number(form.minQuantity) : null,
        quantityUnit: form.quantityUnit as (typeof QUANTITY_UNITS)[number],
        makerFeeRate: form.makerFeeRate ? Number(form.makerFeeRate) : null,
        takerFeeRate: form.takerFeeRate ? Number(form.takerFeeRate) : null,
        marginRate: form.marginRate ? Number(form.marginRate) : null,
        notes: form.notes,
        active: form.active,
      };
      const res = instrument ? await updateCryptoInstrumentAction(instrument.id, payload) : await createCryptoInstrumentAction(payload);
      if (!res.ok) {
        setError({ message: res.error, field: res.field });
        if (!res.field) toast.show(res.error, "error");
        return;
      }
      toast.show(instrument ? "Saved" : "Added", "success");
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={instrument ? `Edit ${instrument.symbol}` : "Add a crypto instrument"}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {error && !error.field ? <p className="mb-4 text-sm text-danger" role="alert">{error.message}</p> : null}
      {Object.keys(live.visible).length ? (
        <div className="mb-4">
          <ErrorSummary issues={live.visible} labels={CRYPTO_FIELD_LABELS} fieldId={fieldId} />
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Symbol" htmlFor={fieldId("symbol")} error={fieldError("symbol")}>
          <Input id={fieldId("symbol")} data-autofocus value={form.symbol} onChange={(e) => setForm((f) => ({ ...f, symbol: e.target.value }))} {...live.inputProps("symbol")} />
        </Field>
        <Field label="Display name" htmlFor={fieldId("displayName")}>
          <Input id={fieldId("displayName")} value={form.displayName} onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))} />
        </Field>
        <Field label="Base asset" htmlFor={fieldId("baseAsset")}>
          <Input id={fieldId("baseAsset")} value={form.baseAsset} onChange={(e) => setForm((f) => ({ ...f, baseAsset: e.target.value }))} />
        </Field>
        <Field label="Quote currency" htmlFor={fieldId("quoteCurrency")}>
          <Input id={fieldId("quoteCurrency")} value={form.quoteCurrency} onChange={(e) => setForm((f) => ({ ...f, quoteCurrency: e.target.value }))} />
        </Field>
        <Field label="Market type" htmlFor={fieldId("marketType")}>
          <Select id={fieldId("marketType")} value={form.marketType} onChange={(e) => setForm((f) => ({ ...f, marketType: e.target.value }))}>
            {CRYPTO_MARKET_TYPES.map((m) => (
              <option key={m} value={m}>
                {MARKET_TYPE_LABELS[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Contract type" htmlFor={fieldId("contractType")}>
          <Select id={fieldId("contractType")} value={form.contractType} onChange={(e) => setForm((f) => ({ ...f, contractType: e.target.value as "linear" | "inverse" }))}>
            {CONTRACT_TYPES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Settlement currency" htmlFor={fieldId("settlementCurrency")} hint={form.contractType === "inverse" ? "Inverse contracts settle in the base asset." : undefined} error={fieldError("settlementCurrency")}>
          <Input id={fieldId("settlementCurrency")} value={form.settlementCurrency} onChange={(e) => setForm((f) => ({ ...f, settlementCurrency: e.target.value }))} {...live.inputProps("settlementCurrency")} />
        </Field>
        <Field label="Contract size" htmlFor={fieldId("contractSize")} hint={contractHint} error={fieldError("contractSize")}>
          <Input id={fieldId("contractSize")} value={form.contractSize} onChange={(e) => setForm((f) => ({ ...f, contractSize: e.target.value }))} {...live.inputProps("contractSize")} />
        </Field>
        <Field label="Tick size" htmlFor={fieldId("tickSize")} error={fieldError("tickSize")}>
          <Input id={fieldId("tickSize")} value={form.tickSize} onChange={(e) => setForm((f) => ({ ...f, tickSize: e.target.value }))} {...live.inputProps("tickSize")} />
        </Field>
        <Field label="Price precision" htmlFor={fieldId("pricePrecision")} error={fieldError("pricePrecision")}>
          <Input id={fieldId("pricePrecision")} value={form.pricePrecision} onChange={(e) => setForm((f) => ({ ...f, pricePrecision: e.target.value }))} {...live.inputProps("pricePrecision")} />
        </Field>
        <Field label="Quantity precision" htmlFor={fieldId("quantityPrecision")} error={fieldError("quantityPrecision")}>
          <Input id={fieldId("quantityPrecision")} value={form.quantityPrecision} onChange={(e) => setForm((f) => ({ ...f, quantityPrecision: e.target.value }))} {...live.inputProps("quantityPrecision")} />
        </Field>
        <Field label="Minimum quantity" htmlFor={fieldId("minQuantity")} error={fieldError("minQuantity")}>
          <Input id={fieldId("minQuantity")} value={form.minQuantity} onChange={(e) => setForm((f) => ({ ...f, minQuantity: e.target.value }))} {...live.inputProps("minQuantity")} />
        </Field>
        <Field label="Quantity unit" htmlFor={fieldId("quantityUnit")}>
          <Select id={fieldId("quantityUnit")} value={form.quantityUnit} onChange={(e) => setForm((f) => ({ ...f, quantityUnit: e.target.value }))}>
            {QUANTITY_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Maker fee rate" htmlFor={fieldId("makerFeeRate")} hint="A fraction, e.g. 0.0005 for 0.05%." error={fieldError("makerFeeRate")}>
          <Input id={fieldId("makerFeeRate")} value={form.makerFeeRate} onChange={(e) => setForm((f) => ({ ...f, makerFeeRate: e.target.value }))} {...live.inputProps("makerFeeRate")} />
        </Field>
        <Field label="Taker fee rate" htmlFor={fieldId("takerFeeRate")} hint="A fraction, e.g. 0.0005 for 0.05%." error={fieldError("takerFeeRate")}>
          <Input id={fieldId("takerFeeRate")} value={form.takerFeeRate} onChange={(e) => setForm((f) => ({ ...f, takerFeeRate: e.target.value }))} {...live.inputProps("takerFeeRate")} />
        </Field>
        <Field label="Margin rate" htmlFor={fieldId("marginRate")} hint="Initial margin as a fraction of notional, where the venue publishes one (e.g. 0.01 for 1%)." error={fieldError("marginRate")}>
          <Input id={fieldId("marginRate")} value={form.marginRate} onChange={(e) => setForm((f) => ({ ...f, marginRate: e.target.value }))} {...live.inputProps("marginRate")} />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Notes" htmlFor={fieldId("notes")}>
          <Input id={fieldId("notes")} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
        </Field>
      </div>
      <div className="mt-4">
        <Checkbox label="Active" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
      </div>
    </Dialog>
  );
}
