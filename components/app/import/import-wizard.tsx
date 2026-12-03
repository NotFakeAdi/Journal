"use client";

import { useId, useMemo, useRef, useState, useTransition } from "react";
import { useToast } from "@/components/ui/toast";
import { Badge, Button, Field, Input, Select } from "@/components/ui/ui";
import { ErrorSummary, useLiveIssues } from "@/components/ui/field-issues";
import { commitImportAction, previewImportAction, type ImportPreview } from "@/lib/journal/actions/import";
import { ASSET_CLASS_LABELS, type AssetClass } from "@/lib/journal/constants";
import { checkSampleRows, validateImportMapping, type FieldIssue } from "@/lib/journal/config-validation";
import { autoMapPreset, DATE_FORMATS, IMPORT_PRESETS, REQUIRED_FIELDS, TARGET_FIELD_LABELS, type DateFormat, type ImportPresetId, type TargetField } from "@/lib/journal/import/presets";
import { parseCsv } from "@/lib/journal/import/csv";

const MAX_BYTES = 2 * 1024 * 1024;

type AccountOption = { id: string; nickname: string; assetClass: AssetClass };
type PhaseOption = { id: string; name: string; accountId: string };

type WizardFieldKey = TargetField | "accountId";
const WIZARD_FIELD_LABELS: Record<WizardFieldKey, string> = { ...TARGET_FIELD_LABELS, accountId: "Account" };

export function ImportWizard({ accounts, phases }: { accounts: AccountOption[]; phases: PhaseOption[] }) {
  const toast = useToast();
  const formId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [filename, setFilename] = useState("");
  const [csvText, setCsvText] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [assetClass, setAssetClass] = useState<AssetClass>("forex");
  const [accountId, setAccountId] = useState("");
  const [phaseId, setPhaseId] = useState("");
  const [presetId, setPresetId] = useState<ImportPresetId>("mt4_forex");
  const [mapping, setMapping] = useState<Partial<Record<TargetField, string>>>({});
  const [dateFormat, setDateFormat] = useState<DateFormat>("ymd");
  const [timeZone, setTimeZone] = useState("UTC");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewing, startPreviewing] = useTransition();
  const [committing, startCommitting] = useTransition();
  const [result, setResult] = useState<{ created: number; duplicates: number; errors: number } | null>(null);

  const accountsForClass = accounts.filter((a) => a.assetClass === assetClass);
  const phasesForAccount = phases.filter((p) => p.accountId === accountId);
  const fields: TargetField[] =
    assetClass === "forex"
      ? ["externalId", "symbol", "direction", "quantity", "openTime", "closeTime", "entryPrice", "exitPrice", "stopLoss", "takeProfit", "commission", "financing", "profit"]
      : ["externalId", "symbol", "direction", "quantity", "openTime", "closeTime", "entryPrice", "exitPrice", "stopLoss", "takeProfit", "commission", "financing", "profit"];

  const mappingIssues = useMemo(() => validateImportMapping(mapping, headers, REQUIRED_FIELDS, TARGET_FIELD_LABELS), [mapping, headers]);
  const wizardIssues: Partial<Record<WizardFieldKey, FieldIssue>> = { ...mappingIssues };
  if (!accountId) wizardIssues.accountId = { message: "Choose an account." };
  const live = useLiveIssues(wizardIssues);
  const sampleRowIssues = useMemo(() => (headers.length ? checkSampleRows(headers, rows, mapping, dateFormat) : []), [headers, rows, mapping, dateFormat]);

  function applyMappingSuggestion(field: TargetField, header: string) {
    setMapping((m) => ({ ...m, [field]: header }));
  }

  function handleFile(file: File) {
    if (file.size > MAX_BYTES) {
      toast.show("That file is larger than 2 MB. Split it and import in parts.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      setCsvText(text);
      setFilename(file.name);
      const { headers: h, rows: r } = parseCsv(text);
      setHeaders(h);
      setRows(r);
      setMapping(autoMapPreset(presetId, h));
      live.reset();
      setStep(2);
    };
    reader.readAsText(file);
  }

  function changePreset(id: ImportPresetId) {
    setPresetId(id);
    setMapping(headers.length ? autoMapPreset(id, headers) : {});
  }

  const wizardInput = useMemo(
    () => ({
      assetClass,
      accountId,
      phaseId: phaseId || null,
      presetId,
      mapping,
      dateFormat,
      timeZone,
      csvText,
      filename,
    }),
    [assetClass, accountId, phaseId, presetId, mapping, dateFormat, timeZone, csvText, filename],
  );

  function runPreview() {
    if (!live.submit()) return;
    startPreviewing(async () => {
      const res = await previewImportAction(wizardInput);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      setPreview(res.data);
      setStep(3);
    });
  }

  function commit() {
    startCommitting(async () => {
      const res = await commitImportAction(wizardInput);
      if (!res.ok) {
        toast.show(res.error, "error");
        return;
      }
      setResult(res.data);
      toast.show(`Imported ${res.data.created} trade(s)`, "success");
    });
  }

  function reset() {
    setStep(1);
    setCsvText("");
    setHeaders([]);
    setRows([]);
    setPreview(null);
    setResult(null);
    setFilename("");
    live.reset();
    if (fileRef.current) fileRef.current.value = "";
  }

  if (result) {
    return (
      <div className="space-y-4 border border-rule-soft p-5">
        <p className="headline text-xl">Import complete</p>
        <dl className="flex gap-6 text-sm">
          <div>
            <dt className="meta">Created</dt>
            <dd className="font-mono tabular text-success">{result.created}</dd>
          </div>
          <div>
            <dt className="meta">Duplicates skipped</dt>
            <dd className="font-mono tabular">{result.duplicates}</dd>
          </div>
          <div>
            <dt className="meta">Errors</dt>
            <dd className="font-mono tabular text-danger">{result.errors}</dd>
          </div>
        </dl>
        <Button variant="secondary" onClick={reset}>
          Import another file
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6 border border-rule-soft p-5">
      <ol className="flex gap-4 text-xs">
        {["Upload", "Settings & mapping", "Preview & import"].map((label, i) => (
          <li key={label} className={step === i + 1 ? "font-medium text-ink" : "text-muted"}>
            {i + 1}. {label}
          </li>
        ))}
      </ol>

      {step === 1 ? (
        <Field label="CSV file" hint="Up to 2 MB. The file is read in your browser and never leaves it until you choose to import.">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
            className="block text-sm"
          />
        </Field>
      ) : null}

      {step >= 2 && step < 3 ? (
        <div className="space-y-5">
          <p className="meta">File: {filename}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Asset class">
              <Select
                value={assetClass}
                onChange={(e) => {
                  const v = e.target.value as AssetClass;
                  setAssetClass(v);
                  setAccountId("");
                  if (v === "crypto" && presetId === "mt4_forex") changePreset("generic_crypto");
                  if (v === "forex" && presetId === "generic_crypto") changePreset("mt4_forex");
                }}
              >
                <option value="forex">{ASSET_CLASS_LABELS.forex}</option>
                <option value="crypto">{ASSET_CLASS_LABELS.crypto}</option>
              </Select>
            </Field>
            <Field label="Format preset" hint={IMPORT_PRESETS.find((p) => p.id === presetId)?.description}>
              <Select value={presetId} onChange={(e) => changePreset(e.target.value as ImportPresetId)}>
                {IMPORT_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Account" htmlFor={`${formId}-accountId`} error={live.message("accountId")}>
              <Select
                id={`${formId}-accountId`}
                value={accountId}
                onChange={(e) => { setAccountId(e.target.value); setPhaseId(""); }}
                {...live.inputProps("accountId")}
              >
                <option value="">Choose an account</option>
                {accountsForClass.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nickname}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Phase" hint="Optional.">
              <Select value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
                <option value="">No phase</option>
                {phasesForAccount.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date format" htmlFor={`${formId}-dateFormat`} hint={DATE_FORMATS.find((d) => d.id === dateFormat)?.example}>
              <Select id={`${formId}-dateFormat`} value={dateFormat} onChange={(e) => setDateFormat(e.target.value as DateFormat)}>
                {DATE_FORMATS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="File time zone" htmlFor={`${formId}-timeZone`} hint="IANA name, e.g. UTC, Europe/London.">
              <Input id={`${formId}-timeZone`} value={timeZone} onChange={(e) => setTimeZone(e.target.value)} />
            </Field>
          </div>

          <div>
            <p className="label">Column mapping</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map((f) => (
                <Field
                  key={f}
                  label={`${TARGET_FIELD_LABELS[f]}${REQUIRED_FIELDS.includes(f) ? " *" : ""}`}
                  htmlFor={`${formId}-map-${f}`}
                  error={live.message(f, (header) => applyMappingSuggestion(f, header))}
                  className="text-xs"
                >
                  <Select id={`${formId}-map-${f}`} value={mapping[f] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [f]: e.target.value || undefined }))} {...live.inputProps(f)}>
                    <option value="">Not in file</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
          </div>

          {sampleRowIssues.length ? (
            <div className="border border-warning/40 bg-warning/5 p-3 text-xs text-ink-2">
              <p className="mb-1 font-medium text-warning">
                <span aria-hidden className="mr-1">△</span>
                {sampleRowIssues.length} row{sampleRowIssues.length === 1 ? "" : "s"} in the first {Math.min(rows.length, 20)} would fail to import with this mapping and date format
              </p>
              {sampleRowIssues.slice(0, 10).map((issue, i) => (
                <p key={i}>
                  Row {issue.row}, {TARGET_FIELD_LABELS[issue.field]}: {issue.message}
                </p>
              ))}
            </div>
          ) : null}

          {Object.keys(live.visible).length ? (
            <ErrorSummary issues={live.visible} labels={WIZARD_FIELD_LABELS} fieldId={(k) => `${formId}-${k === "accountId" ? "accountId" : `map-${k}`}`} />
          ) : null}

          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button variant="primary" onClick={runPreview} loading={previewing}>
              Preview
            </Button>
          </div>
        </div>
      ) : null}

      {step === 3 && preview ? (
        <div className="space-y-4">
          <dl className="flex gap-6 text-sm">
            <div>
              <dt className="meta">Rows in file</dt>
              <dd className="font-mono tabular">{preview.totalRows}</dd>
            </div>
            <div>
              <dt className="meta">Ready to import</dt>
              <dd className="font-mono tabular text-success">{preview.parsed.filter((p) => !p.duplicate).length}</dd>
            </div>
            <div>
              <dt className="meta">Duplicates</dt>
              <dd className="font-mono tabular">{preview.duplicateCount}</dd>
            </div>
            <div>
              <dt className="meta">Skipped (symbol)</dt>
              <dd className="font-mono tabular">{preview.skipped.length}</dd>
            </div>
            <div>
              <dt className="meta">Row errors</dt>
              <dd className="font-mono tabular text-danger">{preview.errors.length}</dd>
            </div>
          </dl>

          <div className="max-h-80 overflow-auto border border-rule-soft">
            <table className="w-full min-w-[40rem] text-left text-xs">
              <thead className="sticky top-0 bg-paper-2">
                <tr>
                  <th scope="col" className="px-2 py-1.5">Row</th>
                  <th scope="col" className="px-2 py-1.5">Symbol</th>
                  <th scope="col" className="px-2 py-1.5">Direction</th>
                  <th scope="col" className="px-2 py-1.5">Qty</th>
                  <th scope="col" className="px-2 py-1.5">Entry</th>
                  <th scope="col" className="px-2 py-1.5">Exit</th>
                  <th scope="col" className="px-2 py-1.5">Opened</th>
                  <th scope="col" className="px-2 py-1.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.parsed.map((p) => (
                  <tr key={p.row} className="border-t border-rule-soft">
                    <td className="px-2 py-1.5 font-mono">{p.row}</td>
                    <td className="px-2 py-1.5 font-mono">{p.symbol ?? "—"}</td>
                    <td className="px-2 py-1.5">{p.direction}</td>
                    <td className="px-2 py-1.5 font-mono">{p.quantity}</td>
                    <td className="px-2 py-1.5 font-mono">{p.entryPrice}</td>
                    <td className="px-2 py-1.5 font-mono">{p.exitPrice ?? "—"}</td>
                    <td className="px-2 py-1.5 font-mono">{p.openedAt ? new Date(p.openedAt).toISOString().slice(0, 16) : "—"}</td>
                    <td className="px-2 py-1.5">{p.duplicate ? <Badge tone="warning">Duplicate</Badge> : <Badge tone="success">New</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview.errors.length ? (
            <div className="border border-danger/40 bg-danger/5 p-3 text-xs text-danger">
              {preview.errors.slice(0, 20).map((e, i) => (
                <p key={i}>
                  Row {e.row}: {e.message}
                </p>
              ))}
            </div>
          ) : null}
          {preview.skipped.length ? (
            <div className="border border-rule-soft p-3 text-xs text-muted">
              <p className="mb-1 font-medium text-ink">
                Skipped, not imported ({preview.skipped.length}){preview.skipped.length > 20 ? " — first 20 shown" : ""}
              </p>
              {preview.skipped.slice(0, 20).map((s, i) => (
                <p key={i}>
                  Row {s.row}: {s.reason}
                </p>
              ))}
            </div>
          ) : null}

          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button variant="primary" onClick={commit} loading={committing} disabled={!preview.parsed.some((p) => !p.duplicate)}>
              Import {preview.parsed.filter((p) => !p.duplicate).length} trade(s) as drafts
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
