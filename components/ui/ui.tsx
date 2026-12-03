"use client";

/**
 * Journal UI kit (from BreezeSK). Deliberately small: square corners, hairline
 * borders, the same type system as the public site. Use these instead of
 * ad-hoc styles so the CMS stays consistent.
 */

import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

/* ------------------------------- Button ---------------------------------- */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "link";
type ButtonSize = "sm" | "md";

const buttonBase =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-sans font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.97] disabled:active:scale-100 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-ink text-paper hover:bg-ink-2 border border-ink",
  secondary: "border border-ink bg-transparent text-ink hover:bg-ink hover:text-paper",
  ghost: "border border-transparent text-ink hover:bg-paper-2",
  // text-paper (not white): white on the `danger` fill is ~1.9:1, far below
  // the 4.5:1 text needs; graphite-900 on it is 8.9:1.
  danger: "border border-danger bg-danger text-paper hover:opacity-90",
  link: "text-ink underline underline-offset-4 decoration-rule-soft hover:decoration-ink px-0! h-auto!",
};
const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-[0.8125rem]",
  md: "h-10 px-4 text-sm",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra?: string) {
  return cx(buttonBase, buttonVariants[variant], buttonSizes[size], extra);
}

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean }
>(function Button({ variant = "secondary", size = "md", loading, className, children, disabled, type, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      className={buttonClass(variant, size, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cx("inline-block size-3.5 animate-spin rounded-full border-[1.5px] border-current border-r-transparent", className)}
    />
  );
}

/* ------------------------------- Fields ---------------------------------- */

// No `focus:outline-none` here: that utility matches plain `:focus` (not
// `:focus-visible`) but with higher specificity than the global
// `:focus-visible` rule in app/globals.css, so it was silently cancelling
// every field's keyboard focus ring, leaving only the border-colour change.
const fieldBase =
  "w-full border border-rule-soft bg-paper px-3 font-sans text-sm text-ink placeholder:text-muted/70 transition-colors hover:border-muted focus:border-ink disabled:opacity-50 aria-invalid:border-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cx(fieldBase, "h-10", className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cx(fieldBase, "min-h-24 py-2.5 leading-relaxed", className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest },
  ref,
) {
  return (
    <select ref={ref} className={cx(fieldBase, "h-10 appearance-none bg-[length:10px] pr-8", className)} {...rest}>
      {children}
    </select>
  );
});

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  className,
  aside,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** A message, or <IssueText> (message + one-click suggestion) from components/ui/field-issues. */
  error?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
  aside?: ReactNode;
}) {
  return (
    <div className={cx("space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={htmlFor} className="label text-ink">
          {label}
        </label>
        {aside ? <span className="meta normal-case">{aside}</span> : null}
      </div>
      {children}
      {error ? (
        <div className="text-[0.8125rem] text-danger" role="alert">
          {error}
        </div>
      ) : hint ? (
        <p className="text-[0.8125rem] leading-snug text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function Checkbox({
  label,
  description,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; description?: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" className="mt-0.5 size-4 accent-ink" {...rest} />
      <label htmlFor={id} className="text-sm leading-snug">
        <span className="font-medium text-ink">{label}</span>
        {description ? <span className="mt-0.5 block text-[0.8125rem] text-muted">{description}</span> : null}
      </label>
    </div>
  );
}

/* ------------------------------- Display --------------------------------- */

const badgeTones = {
  neutral: "border-rule-soft text-ink-2",
  draft: "border-rule-soft text-muted",
  published: "border-ink bg-ink text-paper",
  scheduled: "border-accent text-accent",
  // text-muted on bg-paper-2 is 4.4:1 (fails 4.5:1 for this small/uppercase
  // text); text-ink-2 on the same fill is 7.9:1.
  archived: "border-rule-soft bg-paper-2 text-ink-2",
  warning: "border-accent text-accent",
  success: "border-success text-success",
} as const;

export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof badgeTones; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex h-5 items-center border px-1.5 font-mono text-[0.625rem] uppercase tracking-[0.06em]",
        badgeTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 border-b border-ink pb-5 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        {eyebrow ? <p className="label mb-2 text-muted">{eyebrow}</p> : null}
        <h1 className="headline text-3xl md:text-[2.5rem]">{title}</h1>
        {description ? <p className="mt-2 max-w-2xl text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Panel({
  title,
  description,
  children,
  actions,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("lift border border-rule-soft bg-paper", className)}>
      {title || actions ? (
        <div className="flex items-start justify-between gap-4 border-b border-rule-soft px-5 py-3.5">
          <div>
            {title ? <h2 className="label text-ink">{title}</h2> : null}
            {description ? <p className="mt-1 text-[0.8125rem] text-muted">{description}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center border border-dashed border-rule-soft px-6 py-16 text-center">
      <p className="headline text-2xl">{title}</p>
      {description ? <p className="mt-2 max-w-md text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success" | "warning"; children: ReactNode }) {
  const tones = {
    info: "border-rule-soft bg-paper-2 text-ink-2",
    error: "border-danger/40 bg-danger/5 text-danger",
    success: "border-success/40 bg-success/5 text-success",
    warning: "border-accent/40 bg-accent/5 text-ink",
  };
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cx("border px-4 py-3 text-sm", tones[tone])}>
      {children}
    </div>
  );
}

/* ------------------------------- Dialog ---------------------------------- */

/**
 * Accessible modal built on the native <dialog> element (focus trapping,
 * Escape to close and inert background come for free). React's `autoFocus`
 * cannot work inside it (the dialog is closed when children mount); put
 * `data-autofocus` on the field that should receive focus instead.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // A click lands on the <dialog> itself only from the backdrop, but also when a
  // drag (say, selecting text in a field) starts inside and ends over the
  // backdrop. Only a press that began on the backdrop closes the dialog.
  const pressedBackdrop = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // showModal() focuses the first focusable element (usually "Close").
      // Fields marked data-autofocus get initial focus instead.
      el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);
  const widths = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl" };
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === ref.current;
      }}
      onClick={(e) => {
        const fromBackdrop = pressedBackdrop.current;
        pressedBackdrop.current = false;
        if (fromBackdrop && e.target === ref.current) onClose();
      }}
      className={cx(
        "m-auto w-[calc(100%-2rem)] border border-ink bg-paper p-0 text-ink backdrop:bg-ink/40 backdrop:backdrop-blur-[1px]",
        widths[size],
      )}
    >
      {open ? (
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-rule-soft px-6 py-4">
            <div>
              <h2 id={titleId} className="headline text-2xl">{title}</h2>
              {description ? (
                <p id={descriptionId} className="mt-1 text-sm text-muted">
                  {description}
                </p>
              ) : null}
            </div>
            <button type="button" onClick={onClose} className="label -mr-2 p-2 text-muted hover:text-ink" aria-label="Close">
              Close
            </button>
          </div>
          {children ? <div className="overflow-y-auto px-6 py-5">{children}</div> : null}
          {footer ? <div className="flex justify-end gap-2 border-t border-rule-soft px-6 py-4">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  tone = "danger",
  loading,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  tone?: "danger" | "primary";
  loading?: boolean;
  children?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button variant={tone === "danger" ? "danger" : "primary"} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
