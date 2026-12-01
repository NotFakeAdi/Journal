"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/ui";

/**
 * Route-segment error boundary for everything under `/(app)`. The shell
 * (sidebar/mobile nav) stays mounted — this only replaces the page content,
 * same as any other error.tsx — so navigation out of the broken page still
 * works.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center" role="alert">
      <p className="label text-danger">Something went wrong</p>
      <h1 className="headline text-2xl">This page couldn&apos;t load</h1>
      <p className="max-w-md text-sm text-muted">
        {error.message || "An unexpected error occurred."}
        {error.digest ? <span className="mt-1 block font-mono text-xs text-muted/70">Ref: {error.digest}</span> : null}
      </p>
      <Button variant="primary" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
