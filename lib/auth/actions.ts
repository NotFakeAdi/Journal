"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { z } from "zod";
import { logActivity } from "../activity";
import { changeOwnerCode, enterOwner } from "./access-code";
import { requireOwner } from "./dal";
import { clearDeviceCookie, findTrustedDevice, forgetThisDevice, readDeviceToken, revokeAllTrustedDevices, revokeTrustedDevice, setDeviceCookie } from "./device";
import { padDuration, safeNextPath } from "./next-path";
import { describeUserAgent } from "./user-agent";
import {
  clientNetworkHash,
  endAllOwnerAccess,
  invalidateCurrentSession,
  clearSessionCookie,
  revokeOwnerSession,
  setSessionCookie,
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

  const ua = (await headers()).get("user-agent") ?? "";
  const deviceToken = await readDeviceToken();
  const result = await enterOwner({ code: typeof code === "string" ? code : "", ipHash: await clientNetworkHash(), userAgent: ua, deviceToken });
  if (!result.ok) {
    // An invalid, unknown, revoked or expired device cookie is dropped.
    if (deviceToken && !result.deviceTrusted) await clearDeviceCookie();
    await padDuration(startedAt);
    return { error: ENTRANCE_ERRORS[result.reason], at: Date.now() };
  }

  await setSessionCookie(result.session.token, result.session.expiresAt);
  // Sets a new token, or re-sets the existing one so its max-age follows the sliding expiry.
  await setDeviceCookie(result.device.token, result.device.expiresAt);
  await logActivity({
    userId: "owner",
    action: "auth.login",
    entityType: "owner_session",
    summary: `Entered from ${describeUserAgent(ua)}${result.device.issued ? "; device trusted" : ""}`,
  });
  redirect(next);
}

/**
 * Ends this browser's session. The browser stays a trusted device (that only
 * lifts the overall lockout at the next entry; the code is still required).
 */
export async function logoutAction(): Promise<void> {
  // Public by design (it only ends the caller's own session); log only when a real session ended.
  if (await invalidateCurrentSession()) {
    await logActivity({ userId: "owner", action: "auth.logout", entityType: "owner_session", summary: "Signed out" });
  }
  redirect("/enter");
}

/** Ends this browser's session and revokes its trusted device. */
export async function logoutAndForgetDeviceAction(): Promise<void> {
  // Public like logoutAction: it only affects the caller's own session and device cookie.
  const ended = await invalidateCurrentSession();
  const forgotten = await forgetThisDevice();
  if (ended || forgotten) {
    await logActivity({ userId: "owner", action: "auth.logout", entityType: "trusted_device", summary: "Signed out and forgot this device" });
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
  await clearDeviceCookie();
  await logActivity({
    userId: "owner",
    action: "auth.code_changed",
    entityType: "owner_access_code",
    summary: `Access code changed; ${result.signedOut} other session(s) signed out; ${result.devicesRevoked} trusted device(s) revoked`,
  });
  refresh();
  const parts = ["Code changed."];
  if (result.signedOut) parts.push(`${result.signedOut} other ${result.signedOut === 1 ? "session was" : "sessions were"} signed out.`);
  if (result.devicesRevoked) parts.push(`${result.devicesRevoked} trusted ${result.devicesRevoked === 1 ? "device was" : "devices were"} revoked.`);
  return { error: null, success: parts.join(" "), at: Date.now() };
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

/** Ends every owner session, this one included, and revokes every trusted device. */
export async function signOutEverywhereAction(): Promise<void> {
  await requireOwner();
  const ended = await endAllOwnerAccess();
  await clearSessionCookie();
  await clearDeviceCookie();
  await logActivity({
    userId: "owner",
    action: "auth.logout",
    entityType: "owner_session",
    summary: `Signed out everywhere: ${ended.sessions} session(s) ended, ${ended.devices} trusted device(s) revoked`,
  });
  redirect("/enter");
}

/** Revokes one trusted device. Revoking this browser's own device also clears its cookie. */
export async function revokeDeviceAction(deviceId: string): Promise<SimpleResult> {
  try {
    await requireOwner();
  } catch {
    return { ok: false, error: "Your session has ended. Enter your code again." };
  }
  const parsed = z.uuid().safeParse(deviceId);
  if (!parsed.success) return { ok: false, error: "Unknown device." };
  const current = (await currentDeviceId()) === parsed.data;
  const revoked = await revokeTrustedDevice(parsed.data);
  if (current) await clearDeviceCookie();
  if (revoked) await logActivity({ userId: "owner", action: "auth.logout", entityType: "trusted_device", entityId: parsed.data, summary: "Revoked a trusted device" });
  refresh();
  return revoked ? { ok: true } : { ok: false, error: "That device is no longer trusted." };
}

/** Revokes every trusted device, this one included. Sessions stay signed in. */
export async function revokeAllDevicesAction(): Promise<SimpleResult> {
  try {
    await requireOwner();
  } catch {
    return { ok: false, error: "Your session has ended. Enter your code again." };
  }
  const count = await revokeAllTrustedDevices();
  await clearDeviceCookie();
  await logActivity({ userId: "owner", action: "auth.logout", entityType: "trusted_device", summary: `Revoked all trusted devices (${count})` });
  refresh();
  return { ok: true };
}

async function currentDeviceId(): Promise<string | null> {
  const device = await findTrustedDevice(await readDeviceToken(), { touch: false });
  return device?.id ?? null;
}
