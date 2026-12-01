import { getCurrentSession } from "@/lib/auth/session";
import { mediaResponse, notFound, readyMedia } from "@/lib/media/serve";

/**
 * Owner image stream. Requires a valid owner session; anything else is a
 * plain 404 (no hint whether the image exists). Guests load shared
 * screenshots from /s/<publicId>/media/<id>, where their share cookie is sent.
 */
export async function GET(_request: Request, ctx: RouteContext<"/media/[id]">) {
  const { id } = await ctx.params;
  const session = await getCurrentSession();
  if (!session) return notFound();
  const row = await readyMedia(id);
  if (!row) return notFound();
  return mediaResponse(row, "private, max-age=3600");
}
