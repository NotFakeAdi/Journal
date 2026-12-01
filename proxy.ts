import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic gate: no owner cookie → the entrance screen. A convenience only;
 * real authorisation happens server-side in every page (requireOwnerPage),
 * action (requireOwner) and route handler, against owner_sessions.
 * Guest share pages (/s/...) have their own share-scoped sessions.
 */
const COOKIE = process.env.NODE_ENV === "production" ? "__Host-journal_owner" : "journal_owner";
const TTL_SECONDS = 30 * 24 * 60 * 60;

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get(COOKIE)?.value;

  if (!token) {
    const url = new URL("/enter", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  if (request.method === "GET") {
    response.cookies.set(COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: TTL_SECONDS,
    });
  }
  return response;
}

export const config = {
  // Everything except the entrance, guest shares, media (authorised in its route), Next internals and static files.
  matcher: ["/((?!enter|s/|media/|_next/|favicon|icon|apple-icon|manifest|robots).*)"],
};
