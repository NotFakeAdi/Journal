import { DISCLAIMER } from "@/lib/journal/constants";

/**
 * Shown on every public journal page: the fixed disclaimer, plus any extra
 * text the admin configured in journal settings.
 */
export function Disclaimer({ extra }: { extra?: string }) {
  return (
    <p className="mt-10 max-w-3xl border-t border-rule-soft pt-4 font-sans text-xs leading-relaxed text-muted">
      {DISCLAIMER}
      {extra ? <> {extra}</> : null}
    </p>
  );
}
