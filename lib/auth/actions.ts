"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { z } from "zod";
import { logActivity } from "../activity";
import { changeOwnerCode, completeOwnerEntry, ownerDeviceIdentifier, verifyOwnerCode } from "./access-code";
import { requireOwner } from "./dal";
import { isTrustedDevice, trustThisDevice } from "./device";
import { padDuration, safeNextPath } from "./next-path";
import { describeUserAgent } from "./user-agent";
import {
  clientNetworkHash,
  createSession,
  invalidateAllSessions,
  invalidateCurrentSession,
  clearSessionCookie,
  revokeOwnerSession,
} from "./session";

/**
 * Thin Server Action wrappers. The logic (rate limiting, verification,
 * session rows) lives in ./access-code.ts and ./session.ts, which take plain
 * values and are tested without a request.
 * Codes are never logged and hashes never leave the server.
 */

export type EntranceState = { error: string | null; at?: number };

const ENTRANCE_ERRORS = {
  invalid: "That code did not open the journal.",
  rate_limited: "Too many attempts. Wait a few minutes, then try again.",
  not_configured: "No access code is configured yet.",
} as const;

export async function enterAction(_prev: EntranceState, formData: FormData): Promise<EntranceState> {
  const startedAt = Date.now();
  const code = formData.get("code");
  const next = safeNextPath(formData.get("next"));

  const ipHash = await clientNetworkHash();
  const deviceId = await ownerDeviceIdentifier();
  const trustedDevice = deviceId ? await isTrustedDevice(deviceId) : false;

  const result = await verifyOwnerCode({ code: typeof code === "string" ? code : "", ipHash, trustedDevice });
  if (!result.ok) {
    await padDuration(startedAt);
    return { error: ENTRANCE_ERRORS[result.reason], at: Date.now() };
  }

  await completeOwnerEntry(result.attemptId);
  await createSession();
  if (deviceId) await trustThisDevice(deviceId);
  const ua = (await headers()).get("user-agent") ?? "";
  await logActivity({ userId: "owner", action: "auth.login", entityType: "owner_session", summary: `Entered from ${describeUserAgent(ua)}` });
  redirect(next);
}

/** Ends this browser's session. */
export async function logoutAction(): Promise<void> {
  // Public by design (it only ends the caller's own session); log only when a real session ended.
  if (await invalidateCurrentSession()) {
    await logActivity({ userId: "owner", action: "auth.logout", entityType: "owner_session", summary: "Signed out" });
  }
  redirect("/enter");
}

export type ChangeCodeState = { error: string | null; success: string | null; at?: number };

const CHANGE_ERRORS: Record<string, string> = {
  env: "The code comes from OWNER_ACCESS_CODE_HASH. Change that environment variable to rotate it.",
  not_configured: "No access code is configured.",
  invalid: "The current code is not right.",
  rate_limited: "Too many attempts. Wait a few minutes, then try again.",
  mismatch: "The new code and its confirmation do not match.",
  same: "The new code is the same as the current one.",
};

export async function changeAccessCodeAction(_prev: ChangeCodeState, formData: FormData): Promise<ChangeCodeState> {
  const startedAt = Date.now();
  let sessionId: string;
  try {
    ({ sessionId } = await requireOwner());
  } catch {
    return { error: "Your session has ended. Enter your code again.", success: null, at: Date.now() };
  }
  const read = (name: string) => {
    const v = formData.get(name);
    return typeof v === "string" ? v : "";
  };
  const result = await changeOwnerCode({
    currentCode: read("current"),
    newCode: read("next"),
    confirmCode: read("confirm"),
    keepSessionId: sessionId,
    ipHash: await clientNetworkHash(),
  });
  if (!result.ok) {
    if (result.reason === "invalid") await padDuration(startedAt);
    return { error: result.message ?? CHANGE_ERRORS[result.reason] ?? "The code could not be changed.", success: null, at: Date.now() };
  }
  await logActivity({ userId: "owner", action: "auth.code_changed", entityType: "owner_access_code", summary: `Access code changed; ${result.signedOut} other session(s) signed out` });
  refresh();
  return {
    error: null,
    success: result.signedOut
      ? `Code changed. ${result.signedOut} other ${result.signedOut === 1 ? "session was" : "sessions were"} signed out.`
      : "Code changed.",
    at: Date.now(),
  };
}

export type SimpleResult = { ok: true } | { ok: false; error: string };

export async function revokeSessionAction(targetSessionId: string): Promise<SimpleResult> {
  let sessionId: string;
  try {
    ({ sessionId } = await requireOwner());
  } catch {
    return { ok: false, error: "Your session has ended. Enter your code again." };
  }
  const parsed = z.string().regex(/^[0-9a-f]{64}$/).safeParse(targetSessionId);
  if (!parsed.success) return { ok: false, error: "Unknown session." };
  if (parsed.data === sessionId) return { ok: false, error: "Use “Sign out” to end this session." };
  const removed = await revokeOwnerSession(parsed.data, sessionId);
  if (removed) await logActivity({ userId: "owner", action: "auth.logout", entityType: "owner_session", summary: "Signed out another session" });
  refresh();
  return removed ? { ok: true } : { ok: false, error: "That session has already ended." };
}

/** Ends every owner session, this one included. */
export async function signOutEverywhereAction(): Promise<void> {
  await requireOwner();
  await invalidateAllSessions();
  await clearSessionCookie();
  await logActivity({ userId: "owner", action: "auth.logout", entityType: "owner_session", summary: "Signed out everywhere" });
  redirect("/enter");
}
