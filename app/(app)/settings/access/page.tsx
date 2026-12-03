import type { Metadata } from "next";
import { Suspense } from "react";
import { Section } from "@/components/ui/section";
import { Bone } from "@/components/ui/skeletons";
import { Badge, PageHeader } from "@/components/ui/ui";
import { ownerCodeSource } from "@/lib/auth/access-code";
import { requireOwnerPage } from "@/lib/auth/dal";
import { listTrustedDevices, readDeviceToken } from "@/lib/auth/device";
import { listOwnerSessions } from "@/lib/auth/session";
import { describeUserAgent } from "@/lib/auth/user-agent";
import { ChangeCodeForm, RevokeAllDevicesButton, RevokeDeviceButton, RevokeSessionButton, SignOutButtons } from "./access-forms";

export const metadata: Metadata = { title: "Access" };

export default function AccessSettingsPage() {
  return (
    <div className="space-y-10">
      <PageHeader eyebrow="Settings" title="Access" description="Your access code and the browsers signed in with it." />
      <Suspense fallback={<Bone className="h-96 w-full" aria-hidden />}>
        <Content />
      </Suspense>
    </div>
  );
}

const when = (d: Date) =>
  new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(d) + " UTC";

async function Content() {
  const { sessionId } = await requireOwnerPage();
  const [source, sessions, devices] = await Promise.all([ownerCodeSource(), listOwnerSessions(), readDeviceToken().then((token) => listTrustedDevices(token))]);

  return (
    <div className="space-y-10">
      <Section
        title="Access code"
        description={source === "env" ? "Set by the OWNER_ACCESS_CODE_HASH environment variable." : "Stored (as a scrypt hash) in the database."}
      >
        {source === "env" ? (
          <div className="max-w-2xl space-y-3 text-sm text-ink-2">
            <p>
              The code comes from the <code className="font-mono text-ink">OWNER_ACCESS_CODE_HASH</code> environment variable, so it cannot be changed here. To rotate it, generate a new value on
              your machine, replace the variable in your host&apos;s settings, and redeploy:
            </p>
            <pre className="overflow-x-auto border border-rule-soft bg-paper-2 px-4 py-3 font-mono text-[0.8125rem] text-ink">npm run access:set</pre>
            <p className="text-muted">
              Then use “Sign out everywhere” below so no session opened with the old code survives. Remove the variable instead to manage the code from this page (run{" "}
              <code className="font-mono">npm run access:set -- --store</code> first).
            </p>
          </div>
        ) : (
          <ChangeCodeForm />
        )}
      </Section>

      <Section
        title="Sessions"
        description="Each browser stays signed in for 30 days after it was last used. Changing the code signs out every other session. Signing out ends the session but keeps the browser as a trusted device, unless you choose “Sign out and forget this device”."
      >
        <ul className="divide-y divide-rule-soft border-y border-rule-soft">
          {sessions.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="flex items-center gap-2 text-sm text-ink">
                  {describeUserAgent(s.userAgent)}
                  {s.id === sessionId ? <Badge tone="published">This browser</Badge> : null}
                </p>
                <p className="meta mt-1 normal-case tracking-normal text-muted">
                  Signed in {when(s.createdAt)} · last used {when(s.lastSeenAt)}
                </p>
              </div>
              {s.id === sessionId ? null : <RevokeSessionButton sessionId={s.id} />}
            </li>
          ))}
        </ul>
        <div className="mt-5">
          <SignOutButtons />
        </div>
      </Section>

      <Section
        title="Trusted devices"
        description="Browsers that entered the code before. A trusted device still needs the code; it is only exempt from the lockout that applies after many wrong codes from many networks, so a stranger cannot lock you out. Trust lasts 90 days after the device was last used to enter. Changing the code and signing out everywhere revoke every device."
      >
        {devices.length === 0 ? (
          <p className="border-y border-rule-soft py-4 text-sm text-muted">No trusted devices. The next browser that enters the code becomes one.</p>
        ) : (
          <ul className="divide-y divide-rule-soft border-y border-rule-soft">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="flex items-center gap-2 text-sm text-ink">
                    {d.label || "Unknown browser"}
                    {d.current ? <Badge tone="published">This device</Badge> : null}
                  </p>
                  <p className="meta mt-1 normal-case tracking-normal text-muted">
                    Trusted {when(d.createdAt)} · last used {when(d.lastUsedAt)} · expires {when(d.expiresAt)}
                  </p>
                </div>
                <RevokeDeviceButton deviceId={d.id} current={d.current} />
              </li>
            ))}
          </ul>
        )}
        {devices.length > 0 ? (
          <div className="mt-5">
            <RevokeAllDevicesButton count={devices.length} />
          </div>
        ) : null}
      </Section>
    </div>
  );
}
