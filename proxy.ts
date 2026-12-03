import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic gate for the owner app: no owner cookie → the entrance screen.
 * A convenience only; real authorisation happens server-side in every page
 * (requireOwnerPage), action (requireOwner) and route handler, against
 * owner_sessions.
 *
 * Only the owner session cookie counts. The trusted-device cookie
 * (journal_device) is never read here or in requireOwner/requireOwnerPage:
 * it only lifts the overall lockout at the entrance (lib/auth/device.ts) and
 * grants no access by itself.
 *
 * Not gated here (each authorises itself):
 *  - /enter            the owner entrance
 *  - /s/<publicId>/**  guest shares, with their own share-scoped sessions;
 *                      the owner cookie grants nothing there
 *  - /media/**         /media/<id> checks the owner session; /media/upload
 *                      checks the owner session and an HMAC signature
 */
const COOKIE = process.env.NODE_ENV === "production" ? "__Host-journal_owner" : "journal_owner";
const TTL_SECONDS = 30 * 24 * 60 * 60;

function selfAuthorised(pathname: string): boolean {
  return pathname === "/enter" || pathname.startsWith("/enter/") || pathname.startsWith("/s/") || pathname.startsWith("/media/");
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (selfAuthorised(pathname)) return NextResponse.next();

  const token = request.cookies.get(COOKIE)?.value;

  if (!token) {
    const url = new URL("/enter", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  if (request.method === "GET") {
    // Sliding expiry for the cookie; the database row slides in lib/auth/session.ts.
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
  // Everything except the entrance, guest shares, media (authorised in its routes), Next internals and static files.
  matcher: ["/((?!(?:enter|favicon\.ico|icon|apple-icon|manifest|robots)(?:[./]|$)|s/|media/|_next/).*)"],
};
