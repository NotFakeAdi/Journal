import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-paper px-6 text-center text-ink">
      <p className="label text-muted">404</p>
      <h1 className="headline text-4xl">Nothing here</h1>
      <p className="max-w-sm text-sm text-muted">
        That page doesn&apos;t exist, or isn&apos;t something you have access to.
      </p>
      <Link href="/" className="mt-2 border border-ink px-4 py-2 text-sm font-medium hover:bg-paper-2">
        Back to the dashboard
      </Link>
    </div>
  );
}
