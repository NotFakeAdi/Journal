"use client";

import Link from "next/link";
import type { ComponentProps } from "react";
import { buttonClass } from "./ui";

/**
 * A link styled as an admin button. Lets Server Components render button
 * links (they cannot call `buttonClass` from the client UI kit directly).
 */
export function LinkButton({
  variant = "secondary",
  size = "md",
  className,
  external,
  children,
  ...rest
}: ComponentProps<typeof Link> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "link";
  size?: "sm" | "md";
  /** Opens in a new tab. */
  external?: boolean;
}) {
  return (
    <Link
      className={buttonClass(variant, size, className)}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...rest}
    >
      {children}
    </Link>
  );
}
