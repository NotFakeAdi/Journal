"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Input, Select } from "@/components/ui/ui";

export type TradeFiltersValue = {
  assetClass?: string;
  accountId: string;
  direction: string;
  status: string;
  /** Legacy; no longer offered (publication is not a product concept). */
  publication?: string;
  from: string;
  to: string;
  strategyId: string;
  tagId: string;
  instrumentId: string;
  q: string;
  sort: string;
  dir?: string;
};

/** Filter bar for the trade history. Every change is reflected in the URL, so a filtered view can be bookmarked. */
export function TradeFilters({
  basePath,
  value,
  accounts,
  strategies,
  mistakeTags,
  instruments,
  showAssetClass = false,
}: {
  basePath: string;
  value: TradeFiltersValue;
  accounts: { id: string; nickname: string; assetClass?: string }[];
  strategies: { id: string; name: string }[];
  mistakeTags: { id: string; name: string }[];
  instruments?: { id: string; symbol: string; assetClass?: string }[];
  showAssetClass?: boolean;
}) {
  const router = useRouter();
  const [q, setQ] = useState(value.q);
  const [pending, startNav] = useTransition();

  function go(patch: Partial<TradeFiltersValue>) {
    const next: Record<string, string | undefined> = { ...value, ...patch, publication: undefined };
    // A different asset class invalidates an account/instrument from the other one.
    if (patch.assetClass !== undefined) {
      if (next.accountId && accounts.find((a) => a.id === next.accountId)?.assetClass !== patch.assetClass && patch.assetClass) next.accountId = "";
      if (next.instrumentId && instruments?.find((i) => i.id === next.instrumentId)?.assetClass !== patch.assetClass && patch.assetClass) next.instrumentId = "";
    }
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v && !(k === "sort" && v === "date") && !(k === "dir" && v === "desc")) params.set(k, v);
    startNav(() => router.push(params.toString() ? `${basePath}?${params}` : basePath));
  }

  const ac = value.assetClass ?? "";
  const accountList = ac ? accounts.filter((a) => !a.assetClass || a.assetClass === ac) : accounts;
  const instrumentList = instruments ? (ac ? instruments.filter((i) => !i.assetClass || i.assetClass === ac) : instruments) : null;
  const active = [value.assetClass, value.accountId, value.instrumentId, value.direction, value.status, value.from, value.to, value.strategyId, value.tagId, value.q].filter(Boolean).length;

  return (
    <div className="space-y-3 border-b border-rule-soft pb-4" aria-busy={pending || undefined}>
      <div className="flex flex-wrap items-end gap-2">
        {showAssetClass ? (
          <Select aria-label="Asset class" value={ac} onChange={(e) => go({ assetClass: e.target.value })} className="w-auto min-w-[8rem]">
            <option value="">Forex + Crypto</option>
            <option value="forex">Forex</option>
            <option value="crypto">Crypto</option>
          </Select>
        ) : null}
        <Select aria-label="Account" value={value.accountId} onChange={(e) => go({ accountId: e.target.value })} className="w-auto min-w-[10rem] max-w-[14rem]">
          <option value="">All accounts</option>
          {accountList.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nickname}
            </option>
          ))}
        </Select>
        {instrumentList ? (
          <Select aria-label="Instrument" value={value.instrumentId} onChange={(e) => go({ instrumentId: e.target.value })} className="w-auto min-w-[9rem]">
            <option value="">All instruments</option>
            {instrumentList.map((i) => (
              <option key={i.id} value={i.id}>
                {i.symbol}
              </option>
            ))}
          </Select>
        ) : null}
        <Select aria-label="Status" value={value.status} onChange={(e) => go({ status: e.target.value })} className="w-auto">
          <option value="">Any status</option>
          <option value="open">Open</option>
          <option value="closed">Closed</option>
          <option value="cancelled">Cancelled</option>
        </Select>
        <Select aria-label="Direction" value={value.direction} onChange={(e) => go({ direction: e.target.value })} className="w-auto">
          <option value="">Long &amp; short</option>
          <option value="long">Long</option>
          <option value="short">Short</option>
        </Select>
        <Select aria-label="Strategy or setup" value={value.strategyId} onChange={(e) => go({ strategyId: e.target.value })} className="w-auto max-w-[12rem]">
          <option value="">Any strategy</option>
          {strategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Mistake" value={value.tagId} onChange={(e) => go({ tagId: e.target.value })} className="w-auto max-w-[12rem]">
          <option value="">Any mistake</option>
          {mistakeTags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex items-center gap-1.5 text-[0.8125rem] text-muted">
          From
          <Input type="date" value={value.from} onChange={(e) => go({ from: e.target.value })} className="w-auto" />
        </label>
        <label className="flex items-center gap-1.5 text-[0.8125rem] text-muted">
          to
          <Input type="date" value={value.to} onChange={(e) => go({ to: e.target.value })} className="w-auto" />
        </label>
        <Select aria-label="Sort by" value={value.sort || "date"} onChange={(e) => go({ sort: e.target.value })} className="w-auto">
          <option value="date">Sort: date</option>
          <option value="net">Sort: net P&amp;L</option>
          <option value="r">Sort: R</option>
          <option value="instrument">Sort: instrument</option>
          <option value="account">Sort: account</option>
        </Select>
        <Button size="sm" variant="ghost" className="h-10" onClick={() => go({ dir: value.dir === "asc" ? "desc" : "asc" })} aria-label="Reverse sort order">
          {value.dir === "asc" ? "↑ Ascending" : "↓ Descending"}
        </Button>
        <form
          className="flex gap-1.5"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q: q.trim() });
          }}
        >
          <Input placeholder="Search thesis, notes, lessons…" aria-label="Search trades" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
          <Button type="submit" size="sm" variant="secondary" className="h-10">
            Search
          </Button>
        </form>
        {active ? (
          <Button
            size="sm"
            variant="ghost"
            className="h-10"
            onClick={() => {
              setQ("");
              startNav(() => router.push(basePath));
            }}
          >
            Clear {active} filter{active === 1 ? "" : "s"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
