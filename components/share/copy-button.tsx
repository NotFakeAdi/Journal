"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/ui";

/** Copies a value to the clipboard and confirms in place. */
export function CopyButton({ value, label = "Copy", copiedLabel = "Copied" }: { value: string; label?: string; copiedLabel?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  return (
    <Button size="sm" variant="secondary" onClick={copy} aria-live="polite">
      {state === "copied" ? copiedLabel : state === "failed" ? "Select and copy" : label}
    </Button>
  );
}
