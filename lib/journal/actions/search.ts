"use server";

import { z } from "zod";
import { requireOwner } from "@/lib/auth/dal";
import { searchJournal, type SearchResult, type SearchResultType } from "../server/search";
import type { ActionResult } from "../server/common";
import { failure } from "../server/common";

const inputSchema = z.object({
  query: z.string().trim().max(200),
  type: z.enum(["trade", "strategy", "daily", "review"]).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

/** Owner-only live search, called from the command palette and /search. Debounce on the client — this does no debouncing itself. */
export async function searchJournalAction(
  input: z.input<typeof inputSchema>,
): Promise<ActionResult<{ results: SearchResult[] }>> {
  try {
    await requireOwner();
    const parsed = inputSchema.parse(input);
    if (!parsed.query) return { ok: true, data: { results: [] } };
    const results = await searchJournal(parsed.query, { type: parsed.type as SearchResultType | undefined, limit: parsed.limit });
    return { ok: true, data: { results } };
  } catch (err) {
    return failure(err);
  }
}
