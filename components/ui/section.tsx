import type { ReactNode } from "react";
import { cn } from "./format";

/** Editorial section: ink rule on top, small-caps title, optional action at the right. */
export function Section({
  title,
  action,
  description,
  children,
  className,
  id,
}: {
  title: ReactNode;
  action?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section className={cn("border-t border-ink pt-3", className)} aria-labelledby={headingId} id={id}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 id={headingId} className="label text-ink">
          {title}
        </h2>
        {action ? <div className="shrink-0 text-[0.8125rem]">{action}</div> : null}
      </div>
      {description ? <p className="mt-1 text-[0.8125rem] text-muted">{description}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}
