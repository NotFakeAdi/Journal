import "server-only";
import { db, schema } from "@/db";

export type ActivityAction =
  | "journal.changed"
  | "media.changed"
  | "settings.changed"
  | "share.changed"
  | "auth.login"
  | "auth.logout"
  | "auth.code_changed";

export async function logActivity(entry: {
  userId: string | null;
  action: ActivityAction;
  entityType: string;
  entityId?: string | null;
  summary: string;
}) {
  try {
    await db()
      .insert(schema.activityLog)
      .values({ ...entry, entityId: entry.entityId ?? null, summary: entry.summary.slice(0, 300) });
  } catch (err) {
    // Activity logging must never break the operation it describes.
    console.error("activity log failed", err);
  }
}
