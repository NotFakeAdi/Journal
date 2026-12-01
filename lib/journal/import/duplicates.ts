/**
 * Duplicate detection for imports. A row is a duplicate of an existing trade
 * (in the same account) when it shares the account's external id/ticket, or
 * — when neither has one — the same open time, entry price and size. Pure:
 * the caller supplies the existing keys (loaded from tj_trades) and the
 * candidate rows; nothing here touches the database.
 */

export type DupKeyInput = {
  accountId: string;
  externalId?: string | null;
  /** ISO instant. */
  openedAt: string;
  entryPrice: number;
  quantity: number;
};

export function duplicateKey(input: DupKeyInput): string {
  const ext = input.externalId?.trim();
  if (ext) return `ext:${input.accountId}:${ext}`;
  return `oe:${input.accountId}:${input.openedAt}:${input.entryPrice}:${input.quantity}`;
}

/** Indices (into `candidates`) that already exist, per `existingKeys`, or repeat an earlier candidate in the same batch. */
export function findDuplicateIndices(candidates: DupKeyInput[], existingKeys: Iterable<string>): Set<number> {
  const existing = new Set(existingKeys);
  const seenInBatch = new Set<string>();
  const dup = new Set<number>();
  candidates.forEach((c, i) => {
    const key = duplicateKey(c);
    if (existing.has(key) || seenInBatch.has(key)) dup.add(i);
    seenInBatch.add(key);
  });
  return dup;
}
