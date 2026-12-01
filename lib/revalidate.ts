import "server-only";
import { revalidateTag, updateTag } from "next/cache";
import { TAGS } from "./cache";

type Tag = string;

/**
 * Invalidate cached reads after a mutation.
 * Server Actions use `updateTag` (read-your-own-writes); route handlers
 * (cron) fall back to `revalidateTag` with stale-while-revalidate.
 */
export function invalidate(tags: Tag[], mode: "action" | "route" = "action") {
  for (const tag of new Set(tags)) {
    if (mode === "action") updateTag(tag);
    else revalidateTag(tag, "max");
  }
}

export { TAGS };
