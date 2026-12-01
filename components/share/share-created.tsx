"use client";

import { useSyncExternalStore } from "react";
import type { CreatedShare } from "@/lib/share/types";
import { CopyButton } from "./copy-button";

const subscribe = () => () => {};

/** The link and code of a share just created. The code is never shown again. */
export function ShareCreated({ share }: { share: CreatedShare }) {
  const origin = useSyncExternalStore(subscribe, () => window.location.origin, () => "");
  const url = `${origin}${share.path}`;
  return (
    <div className="space-y-5 border border-ink p-5">
      <div>
        <p className="label text-ink">Share created</p>
        <p className="mt-1 text-[0.8125rem] text-muted">Send the link and the code separately. The code is shown only now; it cannot be recovered later.</p>
      </div>
      <Row label="Link" value={url} />
      <Row label="Access code" value={share.code} mono />
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <p className="label text-muted">{label}</p>
      <div className="mt-1.5 flex items-center gap-3">
        <code className={"min-w-0 flex-1 overflow-x-auto whitespace-nowrap border border-rule-soft bg-paper-2 px-3 py-2 text-sm text-ink " + (mono ? "font-mono tracking-[0.12em]" : "font-mono")}>
          {value}
        </code>
        <CopyButton value={value} />
      </div>
    </div>
  );
}
