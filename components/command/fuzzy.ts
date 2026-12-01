/**
 * Minimal subsequence-based fuzzy matcher (no dependency): every character
 * of `query` must appear in `text`, in order, case-insensitively.
 * Consecutive matches and an early match score higher, so "nt" ranks
 * "New trade" above "Settings".
 */
export function fuzzyScore(text: string, query: string): number | null {
  if (!query) return 0;
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  let ti = 0;
  let score = 0;
  let streak = 0;
  for (let qi = 0; qi < q.length; qi += 1) {
    const idx = t.indexOf(q[qi], ti);
    if (idx === -1) return null;
    streak = idx === ti ? streak + 1 : 1;
    score += 10 - Math.min(9, idx - ti) + streak * 2;
    ti = idx + 1;
  }
  // Reward matches near the start of the string and tighter overall matches.
  score += Math.max(0, 20 - t.indexOf(q[0]));
  score -= (t.length - q.length) * 0.1;
  return score;
}

export function fuzzyFilter<T>(items: T[], query: string, text: (item: T) => string, limit?: number): T[] {
  if (!query.trim()) return limit ? items.slice(0, limit) : items;
  const scored = items
    .map((item) => ({ item, score: fuzzyScore(text(item), query) }))
    .filter((x): x is { item: T; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score);
  const list = scored.map((x) => x.item);
  return limit ? list.slice(0, limit) : list;
}
