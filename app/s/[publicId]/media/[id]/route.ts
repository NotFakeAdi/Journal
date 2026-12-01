import { isMediaId } from "@/lib/media/url";
import { mediaResponse, notFound } from "@/lib/media/serve";
import { shareMediaRow } from "@/lib/share/projections";
import { currentGuestShare } from "@/lib/share/session";

/**
 * Guest image stream. Lives under /s/<publicId>/ so the share cookie (scoped
 * to that path) is sent. Serves only screenshots attached to the shared
 * trade, only when the share includes media, re-checking the guest session
 * and the share on every request. The owner cookie grants nothing here.
 */
export async function GET(_request: Request, ctx: RouteContext<"/s/[publicId]/media/[id]">) {
  const { publicId, id } = await ctx.params;
  if (!isMediaId(id)) return notFound();
  const share = await currentGuestShare(publicId);
  if (!share) return notFound();
  const row = await shareMediaRow(share, id);
  if (!row) return notFound();
  // no-store: revoking a share takes effect on the next request.
  return mediaResponse(row, "private, no-store");
}
