import "server-only";
import { redirect } from "next/navigation";
import { getCurrentSession, type SessionUser } from "./session";

/**
 * Data-access-layer guards. Every owner page, server action and owner route
 * handler must call one of these — the proxy redirect is only a convenience.
 */

/** For pages/layouts: redirects to the login screen when not signed in. */
export async function requireOwnerPage(): Promise<{ user: SessionUser; sessionId: string }> {
  const result = await getCurrentSession();
  if (!result || result.user.role !== "owner") redirect("/enter");
  return { user: result.user, sessionId: result.session.id };
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Not authorised");
    this.name = "UnauthorizedError";
  }
}

/** For server actions and route handlers: throws instead of redirecting. */
export async function requireOwner(): Promise<{ user: SessionUser; sessionId: string }> {
  const result = await getCurrentSession();
  // Only the owner role exists today; any other role is denied until its permissions are designed.
  if (!result || result.user.role !== "owner") throw new UnauthorizedError();
  return { user: result.user, sessionId: result.session.id };
}
