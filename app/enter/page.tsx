import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CodeForm } from "@/components/share/code-form";
import { EntranceFrame, EntranceHeading } from "@/components/share/entrance";
import { ownerCodeSource } from "@/lib/auth/access-code";
import { enterAction } from "@/lib/auth/actions";
import { safeNextPath } from "@/lib/auth/next-path";
import { getCurrentSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Enter", robots: { index: false, follow: false } };

/** The owner entrance. No registration: the access code is the identity. */
export default function EnterPage({ searchParams }: PageProps<"/enter">) {
  return (
    <EntranceFrame footer="Private. Every attempt is rate limited.">
      <Suspense fallback={<EntranceSkeleton />}>
        <Entrance searchParams={searchParams} />
      </Suspense>
    </EntranceFrame>
  );
}

async function Entrance({ searchParams }: { searchParams: PageProps<"/enter">["searchParams"] }) {
  const sp = await searchParams;
  const next = safeNextPath(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  if (await getCurrentSession()) redirect(next);

  const source = await ownerCodeSource();
  if (source === "none") {
    return (
      <div>
        <EntranceHeading eyebrow="Setup" title="No access code configured." lead="Set one on the server, then come back. The first code can never be set from the web." />
        <pre className="meta mt-6 overflow-x-auto border border-graphite-700 bg-graphite-800/60 px-4 py-3 text-graphite-100 normal-case tracking-normal">
          npm run access:set -- --store
        </pre>
        <p className="mt-3 text-[0.8125rem] leading-relaxed text-graphite-400">
          Or run <code className="font-mono text-graphite-200">npm run access:set</code> without <code className="font-mono text-graphite-200">--store</code> and put the printed value in{" "}
          <code className="font-mono text-graphite-200">OWNER_ACCESS_CODE_HASH</code>.
        </p>
      </div>
    );
  }

  return (
    <div>
      <EntranceHeading title="Your trading space." lead="Enter your access code." />
      <CodeForm action={enterAction} next={next === "/" ? undefined : next} label="Access code" />
    </div>
  );
}

function EntranceSkeleton() {
  return (
    <div aria-hidden>
      <div className="h-7 w-48 animate-pulse bg-graphite-800" />
      <div className="mt-3 h-4 w-40 animate-pulse bg-graphite-800" />
      <div className="mt-10 h-11 border-b border-graphite-700" />
    </div>
  );
}
