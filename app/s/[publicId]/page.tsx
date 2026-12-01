import type { Metadata } from "next";
import { Suspense } from "react";
import { CodeForm } from "@/components/share/code-form";
import { EntranceFrame, EntranceHeading, LinkUnavailable } from "@/components/share/entrance";
import { GuestFrame, GuestView } from "@/components/share/guest-view";
import { enterShareAction, leaveShareAction } from "@/lib/share/actions";
import { isValidPublicId } from "@/lib/share/codes";
import { loadShareView } from "@/lib/share/projections";
import { shareEntrance } from "@/lib/share/service";
import { currentGuestShare } from "@/lib/share/session";

export const metadata: Metadata = { title: "Shared with you", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * A guest share. Every request re-checks the guest session (cookie scoped to
 * this path) and the share itself; the owner cookie grants nothing here.
 * Unknown, expired and revoked links all render the same neutral page.
 */
export default function SharePage({ params }: PageProps<"/s/[publicId]">) {
  return (
    <Suspense fallback={<GuestSkeleton />}>
      <Guest params={params} />
    </Suspense>
  );
}

async function Guest({ params }: { params: PageProps<"/s/[publicId]">["params"] }) {
  const { publicId } = await params;
  if (!isValidPublicId(publicId)) return <LinkUnavailable />;

  const share = await currentGuestShare(publicId);
  if (share) {
    const view = await loadShareView(share);
    if (!view) return <LinkUnavailable />;
    return (
      <GuestFrame
        expiresAt={share.expiresAt}
        leave={
          <form action={leaveShareAction.bind(null, publicId)}>
            <button type="submit" className="label text-muted transition-colors hover:text-ink">
              Leave
            </button>
          </form>
        }
      >
        <GuestView view={view} />
      </GuestFrame>
    );
  }

  const entrance = await shareEntrance(publicId);
  if (!entrance) return <LinkUnavailable />;
  return (
    <EntranceFrame footer="Read-only. Every attempt is rate limited.">
      <EntranceHeading eyebrow="Shared with you" title={entrance.title} lead="Enter the access code you were given." />
      <CodeForm action={enterShareAction.bind(null, publicId)} label="Access code" submitLabel="Open" autoComplete="off" />
    </EntranceFrame>
  );
}

function GuestSkeleton() {
  return <div className="min-h-dvh bg-graphite-900" aria-hidden />;
}
