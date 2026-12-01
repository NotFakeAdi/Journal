import type { ReactNode } from "react";

/**
 * The small label above a page's title ("Section", "Archive", "About"…),
 * set as a small uppercase label.
 */
export function Eyebrow({ as: Tag = "p", children }: { as?: "p" | "h1"; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <Tag className="label text-muted">{children}</Tag>
    </div>
  );
}
