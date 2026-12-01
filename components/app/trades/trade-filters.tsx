"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, Input, Select } from "@/components/ui/ui";

export type TradeFiltersValue = {
  accountId: string;
  direction: string;
  status: string;
  publication: string;
  from: string;
  to: string;
  strategyId: string;
  tagId: string;
  instrumentId: string;
  q: string;
  sort: string;
};

export function TradeFilters({
  basePath,
  value,
  accounts,
  strategies,
  mistakeTags,
  instruments,
}: {
  basePath: string;
  value: TradeFiltersValue;
  accounts: { id: string; nickname: string }[];
  strategies: { id: string; name: string }[];
  mistakeTags: { id: string; name: string }[];
  instruments?: { id: string; symbol: string }[];
}) {
  const router = useRouter();
  const [q, setQ] = useState(value.q);
  const [, startNav] = useTransition();

  function go(patch: Partial<TradeFiltersValue>) {
    const next = { ...value, ...patch };
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) params.set(k, v);
    startNav(() => router.push(params.toString() ? `${basePath}?${params}` : basePath));
  }

  return (
    <div className="flex flex-wrap items-end gap-3 border-b border-rule-soft pb-4">
      <Select value={value.accountId} onChange={(e) => go({ accountId: e.target.value })} className="max-w-[12rem]">
        <option value="">All accounts</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.nickname}
          </option>
        ))}
      </Select>
      {instruments ? (
        <Select value={value.instrumentId} onChange={(e) => go({ instrumentId: e.target.value })} className="max-w-[10rem]">
          <option value="">All instruments</option>
          {instruments.map((i) => (
            <option key={i.id} value={i.id}>
              {i.symbol}
            </option>
          ))}
        </Select>
      ) : null}
      <Select value={value.direction} onChange={(e) => go({ direction: e.target.value })} className="max-w-[8rem]">
        <option value="">Any direction</option>
        <option value="long">Long</option>
        <option value="short">Short</option>
      </Select>
      <Select value={value.status} onChange={(e) => go({ status: e.target.value })} className="max-w-[8rem]">
        <option value="">Any status</option>
        <option value="open">Open</option>
        <option value="closed">Closed</option>
        <option value="cancelled">Cancelled</option>
      </Select>
      <Select value={value.publication} onChange={(e) => go({ publication: e.target.value })} className="max-w-[9rem]">
        <option value="">Any publication</option>
        <option value="draft">Draft</option>
        <option value="published">Published</option>
        <option value="archived">Archived</option>
      </Select>
      <Select value={value.strategyId} onChange={(e) => go({ strategyId: e.target.value })} className="max-w-[10rem]">
        <option value="">Any strategy/setup</option>
        {strategies.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </Select>
      <Select value={value.tagId} onChange={(e) => go({ tagId: e.target.value })} className="max-w-[10rem]">
        <option value="">Any mistake</option>
        {mistakeTags.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </Select>
      <Input type="date" value={value.from} onChange={(e) => go({ from: e.target.value })} className="max-w-[9rem]" aria-label="From date" />
      <Input type="date" value={value.to} onChange={(e) => go({ to: e.target.value })} className="max-w-[9rem]" aria-label="To date" />
      <Select value={value.sort} onChange={(e) => go({ sort: e.target.value })} className="max-w-[8rem]">
        <option value="date">By date</option>
        <option value="net">By net</option>
        <option value="r">By R</option>
      </Select>
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q });
        }}
      >
        <Input placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-[12rem]" />
        <Button type="submit" size="sm" variant="secondary">
          Search
        </Button>
      </form>
      <Button size="sm" variant="ghost" onClick={() => router.push(basePath)}>
        Clear
      </Button>
    </div>
  );
}
