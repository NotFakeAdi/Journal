"use client";

import { useRouter } from "next/navigation";
import { ASSET_CLASS_LABELS, ASSET_CLASSES, PHASE_STATUSES } from "@/lib/journal/constants";
import { Field, Select } from "@/components/ui/ui";

export type PhaseFilterValues = { assetClass: string; status: string; firmId: string };

export function PhaseFilters({ value, firms }: { value: PhaseFilterValues; firms: { id: string; name: string }[] }) {
  const router = useRouter();

  function navigate(patch: Partial<PhaseFilterValues>) {
    const next = { ...value, ...patch };
    const params = new URLSearchParams();
    if (next.assetClass) params.set("assetClass", next.assetClass);
    if (next.status) params.set("status", next.status);
    if (next.firmId) params.set("firm", next.firmId);
    const qs = params.toString();
    router.push(qs ? `/phases?${qs}` : "/phases");
  }

  return (
    <div className="flex flex-wrap gap-3">
      <Field label="Asset class" className="w-44">
        <Select value={value.assetClass} onChange={(e) => navigate({ assetClass: e.target.value })}>
          <option value="">All</option>
          {ASSET_CLASSES.map((a) => (
            <option key={a} value={a}>{ASSET_CLASS_LABELS[a]}</option>
          ))}
        </Select>
      </Field>
      <Field label="Status" className="w-44">
        <Select value={value.status} onChange={(e) => navigate({ status: e.target.value })}>
          <option value="">All</option>
          {PHASE_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </Select>
      </Field>
      <Field label="Firm" className="w-44">
        <Select value={value.firmId} onChange={(e) => navigate({ firmId: e.target.value })}>
          <option value="">All firms</option>
          {firms.map((f) => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
