import { ShareButton } from "@/components/share/share-button";
import type { ReviewKind } from "@/lib/journal/constants";

/** The share control on a review: a code-protected guest link to this one review. */
export function ReviewShareSlot({ kind, id, title }: { kind: ReviewKind; id: string; title: string }) {
  return <ShareButton resourceType={kind === "weekly" ? "weekly_review" : "monthly_review"} resourceId={id} defaultTitle={title} />;
}
