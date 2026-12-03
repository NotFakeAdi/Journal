"use client";

import { useId } from "react";
import {
  matchPreset,
  permissionCatalogue,
  presetPermissions,
  SHARE_PRESET_DESCRIPTIONS,
  SHARE_PRESET_LABELS,
  togglePermission,
  type PermissionFlags,
  type SharePresetChoice,
} from "@/lib/share/permissions";
import type { ShareResourceType } from "@/lib/share/types";

/**
 * Presets plus the category checklist for one resource type. Presets only
 * fill the flags; "Custom" is whatever the checklist says.
 */
export function PermissionsPicker({
  resourceType,
  value,
  onChange,
}: {
  resourceType: ShareResourceType;
  value: PermissionFlags;
  onChange: (next: PermissionFlags) => void;
}) {
  const id = useId();
  const catalogue = permissionCatalogue(resourceType);
  const preset = matchPreset(resourceType, value);
  const groups = [...new Set(catalogue.map((d) => d.group))];

  return (
    <fieldset className="space-y-5">
      <legend className="label text-ink">What the guest sees</legend>
      <div role="radiogroup" aria-label="Preset" className="grid gap-2 sm:grid-cols-3">
        {(["performance", "full", "custom"] as SharePresetChoice[]).map((p) => (
          <label
            key={p}
            className={`flex cursor-pointer flex-col gap-1 border px-3 py-2.5 text-sm transition-colors ${preset === p ? "border-ink bg-paper-2" : "border-rule-soft hover:border-rule"}`}
          >
            <span className="flex items-center gap-2 font-medium text-ink">
              <input
                type="radio"
                name={`${id}-preset`}
                className="accent-ink"
                checked={preset === p}
                onChange={() => {
                  if (p !== "custom") onChange(presetPermissions(resourceType, p));
                }}
              />
              {SHARE_PRESET_LABELS[p]}
            </span>
            <span className="text-[0.8125rem] leading-snug text-muted">{SHARE_PRESET_DESCRIPTIONS[p]}</span>
          </label>
        ))}
      </div>

      {groups.map((group) => (
        <div key={group}>
          <p className="label mb-2 text-muted">{group}</p>
          <ul className="space-y-2.5">
            {catalogue
              .filter((d) => d.group === group)
              .map((d) => {
                const inputId = `${id}-${d.key}`;
                const parentOff = !!d.parent && !value[d.parent];
                return (
                  <li key={d.key} className={`flex items-start gap-3 ${d.parent ? "pl-7" : ""}`}>
                    <input
                      id={inputId}
                      type="checkbox"
                      className="mt-0.5 size-4 accent-ink"
                      checked={!!value[d.key]}
                      onChange={(e) => onChange(togglePermission(resourceType, value, d.key, e.target.checked))}
                    />
                    <label htmlFor={inputId} className="text-sm leading-snug">
                      <span className="font-medium text-ink">{d.label}</span>
                      <span className="mt-0.5 block text-[0.8125rem] text-muted">
                        {d.description}
                        {parentOff ? " Ticking it also shares strategy and setup." : ""}
                      </span>
                    </label>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
      <p className="text-[0.8125rem] text-muted">Private notes, account details, balances and other trades are never shared.</p>
    </fieldset>
  );
}
