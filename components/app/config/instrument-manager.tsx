"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  createCryptoInstrumentAction,
  deleteCryptoInstrumentAction,
  setCryptoInstrumentActiveAction,
  updateCryptoInstrumentAction,
  updateForexInstrumentAction,
} from "@/lib/journal/actions/instruments";
import { CONTRACT_TYPES, CRYPTO_MARKET_TYPES, MARKET_TYPE_LABELS, QUANTITY_UNITS } from "@/lib/journal/constants";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Checkbox, ConfirmDialog, Dialog, Field, Input, Panel, Select } from "@/components/ui/ui";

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

export function InstrumentManager({ forex, crypto }: { forex: Instrument | null; crypto: Instrument[] }) {
  return (
    <div className="space-y-8">
      <ForexInstrumentPanel instrument={forex} />
      <CryptoInstrumentPanel instruments={crypto} />
    </div>
  );
}

function ForexInstrumentPanel({ instrument }: { instrument: Instrument | null }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startPending] = useTransition();
  const [form, setForm] = useState({
    contractSize: String(instrument?.contractSize ?? 100000),
    pipSize: String(instrument?.pipSize ?? 0.0001),
    tickSize: instrument?.tickSize != null ? String(instrument.tickSize) : "",
    pricePrecision: String(instrument?.pricePrecision ?? 5),
    quantityPrecision: String(instrument?.quantityPrecision ?? 2),
    minQuantity: instrument?.minQuantity != null ? String(instrument.minQuantity) : "",
    commissionPerLot: instrument?.commissionPerLot != null ? String(instrument.commissionPerLot) : "",
    notes: instrument?.notes ?? "",
    active: instrument?.active ?? true,
  });

  if (!instrument) {
    return (
      <Panel title="Forex — EURUSD">
        <p className="text-sm text-muted">The EURUSD instrument hasn&rsquo;t been created yet. It is created automatically the first time this page loads.</p>
      </Panel>
    );
  }

  const forexId = instrument.id;

  function save() {
    startPending(async () => {
      const res = await updateForexInstrumentAction(forexId, {
        contractSize: Number(form.contractSize),
        pipSize: Number(form.pipSize),
        tickSize: form.tickSize ? Number(form.tickSize) : null,
        pricePrecision: Number(form.pricePrecision),
        quantityPrecision: Number(form.quantityPrecision),
        minQuantity: form.minQuantity ? Number(form.minQuantity) : null,
        commissionPerLot: form.commissionPerLot ? Number(form.commissionPerLot) : null,
        notes: form.notes,
        active: form.active,
      });
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      toast.show("Saved", "success");
      router.refresh();
    });
  }

  return (
    <Panel title="Forex — EURUSD" description="The only forex pair the journal tracks. Extend the spec here; no pair picker is needed.">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Contract size" hint="Units of EUR per standard lot.">
          <Input value={form.contractSize} onChange={(e) => setForm((f) => ({ ...f, contractSize: e.target.value }))} />
        </Field>
        <Field label="Pip size">
          <Input value={form.pipSize} onChange={(e) => setForm((f) => ({ ...f, pipSize: e.target.value }))} />
        </Field>
        <Field label="Tick size">
          <Input value={form.tickSize} onChange={(e) => setForm((f) => ({ ...f, tickSize: e.target.value }))} />
        </Field>
        <Field label="Price precision">
          <Input value={form.pricePrecision} onChange={(e) => setForm((f) => ({ ...f, pricePrecision: e.target.value }))} />
        </Field>
        <Field label="Quantity precision">
          <Input value={form.quantityPrecision} onChange={(e) => setForm((f) => ({ ...f, quantityPrecision: e.target.value }))} />
        </Field>
        <Field label="Minimum size (lots)">
          <Input value={form.minQuantity} onChange={(e) => setForm((f) => ({ ...f, minQuantity: e.target.value }))} />
        </Field>
        <Field label="Commission per lot" hint="Round-turn, in the account currency. Prefills new trades.">
          <Input value={form.commissionPerLot} onChange={(e) => setForm((f) => ({ ...f, commissionPerLot: e.target.value }))} />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Notes">
          <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
        </Field>
      </div>
      <div className="mt-4">
        <Checkbox label="Active" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
      </div>
      <div className="mt-5">
        <Button variant="primary" loading={pending} onClick={save}>
          Save
        </Button>
      </div>
    </Panel>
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
                <th className="label py-2">Symbol</th>
                <th className="label py-2">Market</th>
                <th className="label py-2">Contract</th>
                <th className="label py-2">Settles</th>
                <th className="label py-2">Fees (mkr/tkr)</th>
                <th className="label py-2">Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {instruments.map((i) => (
                <tr key={i.id} className="border-b border-rule-soft">
                  <td className="py-2.5">{i.symbol}</td>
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
          makerFeeRate: instrument.makerFeeRate != null ? String(instrument.makerFeeRate) : "",
          takerFeeRate: instrument.takerFeeRate != null ? String(instrument.takerFeeRate) : "",
          marginRate: instrument.marginRate != null ? String(instrument.marginRate) : "",
          notes: instrument.notes,
          active: instrument.active,
        }
      : blankCrypto,
  );
  const [pending, startPending] = useTransition();

  const contractHint =
    form.contractType === "inverse" ? "USD value per contract for inverse contracts." : "Units of the base asset per contract for linear contracts.";

  function save() {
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
        makerFeeRate: form.makerFeeRate ? Number(form.makerFeeRate) / 100 : null,
        takerFeeRate: form.takerFeeRate ? Number(form.takerFeeRate) / 100 : null,
        marginRate: form.marginRate ? Number(form.marginRate) / 100 : null,
        notes: form.notes,
        active: form.active,
      };
      const res = instrument ? await updateCryptoInstrumentAction(instrument.id, payload) : await createCryptoInstrumentAction(payload);
      if (!res.ok) {
        toast.show(res.error, "error");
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
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Symbol">
          <Input data-autofocus value={form.symbol} onChange={(e) => setForm((f) => ({ ...f, symbol: e.target.value }))} />
        </Field>
        <Field label="Display name">
          <Input value={form.displayName} onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))} />
        </Field>
        <Field label="Base asset">
          <Input value={form.baseAsset} onChange={(e) => setForm((f) => ({ ...f, baseAsset: e.target.value }))} />
        </Field>
        <Field label="Quote currency">
          <Input value={form.quoteCurrency} onChange={(e) => setForm((f) => ({ ...f, quoteCurrency: e.target.value }))} />
        </Field>
        <Field label="Market type">
          <Select value={form.marketType} onChange={(e) => setForm((f) => ({ ...f, marketType: e.target.value }))}>
            {CRYPTO_MARKET_TYPES.map((m) => (
              <option key={m} value={m}>
                {MARKET_TYPE_LABELS[m]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Contract type">
          <Select value={form.contractType} onChange={(e) => setForm((f) => ({ ...f, contractType: e.target.value as "linear" | "inverse" }))}>
            {CONTRACT_TYPES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Settlement currency">
          <Input value={form.settlementCurrency} onChange={(e) => setForm((f) => ({ ...f, settlementCurrency: e.target.value }))} />
        </Field>
        <Field label="Contract size" hint={contractHint}>
          <Input value={form.contractSize} onChange={(e) => setForm((f) => ({ ...f, contractSize: e.target.value }))} />
        </Field>
        <Field label="Tick size">
          <Input value={form.tickSize} onChange={(e) => setForm((f) => ({ ...f, tickSize: e.target.value }))} />
        </Field>
        <Field label="Price precision">
          <Input value={form.pricePrecision} onChange={(e) => setForm((f) => ({ ...f, pricePrecision: e.target.value }))} />
        </Field>
        <Field label="Quantity precision">
          <Input value={form.quantityPrecision} onChange={(e) => setForm((f) => ({ ...f, quantityPrecision: e.target.value }))} />
        </Field>
        <Field label="Minimum quantity">
          <Input value={form.minQuantity} onChange={(e) => setForm((f) => ({ ...f, minQuantity: e.target.value }))} />
        </Field>
        <Field label="Quantity unit">
          <Select value={form.quantityUnit} onChange={(e) => setForm((f) => ({ ...f, quantityUnit: e.target.value }))}>
            {QUANTITY_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Maker fee %">
          <Input value={form.makerFeeRate} onChange={(e) => setForm((f) => ({ ...f, makerFeeRate: e.target.value }))} />
        </Field>
        <Field label="Taker fee %">
          <Input value={form.takerFeeRate} onChange={(e) => setForm((f) => ({ ...f, takerFeeRate: e.target.value }))} />
        </Field>
        <Field label="Margin rate %" hint="Initial margin as % of notional, where the venue publishes one.">
          <Input value={form.marginRate} onChange={(e) => setForm((f) => ({ ...f, marginRate: e.target.value }))} />
        </Field>
      </div>
      <div className="mt-4">
        <Field label="Notes">
          <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
        </Field>
      </div>
      <div className="mt-4">
        <Checkbox label="Active" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
      </div>
    </Dialog>
  );
}
