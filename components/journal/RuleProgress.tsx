import { ProgressRing } from "@/components/motion";
import type { PhaseEvaluation, RuleCheck } from "@/lib/journal/calc/rules";
import { formatPercent } from "./format";

const STATUS_LABEL: Record<RuleCheck["status"], string> = {
  ok: "On track",
  warning: "Warning",
  breached: "Breached",
  met: "Met",
  in_progress: "In progress",
  unknown: "Not measured",
};

const STATUS_CLASS: Record<RuleCheck["status"], string> = {
  ok: "text-success",
  warning: "text-accent",
  breached: "text-danger",
  met: "text-success",
  in_progress: "text-ink-2",
  unknown: "text-muted",
};

/** Rule-compliance estimate for a phase. Always carries evaluation.note (ESTIMATE_NOTE). */
export function RuleProgress({ evaluation }: { evaluation: PhaseEvaluation }) {
  return (
    <div>
      <ul className="divide-y divide-rule-soft border border-rule-soft">
        {evaluation.checks.map((c) => (
          <li key={c.key} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
            <div>
              <p className="voice-title text-sm text-ink">{c.label}</p>
              <p className="meta mt-0.5 normal-case tracking-normal text-muted">{c.detail}</p>
            </div>
            <div className="flex items-center gap-3 text-right">
              <div>
                <span className={`label ${STATUS_CLASS[c.status]}`}>{STATUS_LABEL[c.status]}</span>
                {c.progressPct !== null ? <p className="meta tabular mt-0.5 normal-case tracking-normal text-muted">{formatPercent(c.progressPct)}</p> : null}
              </div>
              {c.progressPct !== null ? (
                // Decorative beside the visible status/percent text above (aria-hidden by default with no `label`) — not a second announcement of the same figure.
                <ProgressRing value={c.progressPct / 100} size={28} strokeWidth={2.5} className={STATUS_CLASS[c.status]} />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <p className="meta mt-3 max-w-2xl normal-case tracking-normal text-muted">{evaluation.note}</p>
    </div>
  );
}
