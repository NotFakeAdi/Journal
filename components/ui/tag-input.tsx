"use client";

/**
 * Chips input: several short entries in one field (entry models, confluences,
 * timeframes, feelings).
 *
 *  - Type, then Enter or a comma to add; pasting "FVG, OTE, SMT" adds all three.
 *    Leaving the field adds what was typed when it is valid, so nothing typed is lost.
 *  - Backspace in the empty input removes the last chip; each chip has its own ×.
 *  - Suggestions filter as you type; ↑/↓ move, Enter picks, Esc closes. Free
 *    text is allowed unless `restrict` is set (then only the suggestions).
 *  - No duplicates (case-insensitive), a maximum count and length per item,
 *    with live messages and one-click fixes (docs/VALIDATION.md).
 *
 * Live-validation props from useLiveIssues (aria-invalid, data-field-state,
 * onBlur, onInput) may be spread in; the box takes the red/amber/green state.
 */

import { useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { checkTagDraft, type TagRules } from "@/lib/journal/trade-validation";
import { IssueText } from "./field-issues";
import { cx } from "./ui";

export type TagInputProps = {
  id: string;
  value: string[];
  onChange: (next: string[]) => void;
  suggestions?: readonly string[];
  placeholder?: string;
  /** Default 20. */
  maxItems?: number;
  /** Per item. Default 80. */
  maxLength?: number;
  /** For lists stored as one text column: the limit on the items joined with ", ". */
  maxJoinedLength?: number;
  /** Only values from `suggestions` (case-insensitive), e.g. timeframes. */
  restrict?: boolean;
  /** Maps a near miss onto a suggestion ("4hr" → "4h"), offered as a one-click fix. */
  normalize?: (text: string) => string | null;
  /** One item and several, in messages: "entry model" / "entry models". */
  itemLabel?: string;
  itemsLabel?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** From useLiveIssues().inputProps. */
  "aria-invalid"?: true;
  "data-field-state"?: string;
  onBlur?: () => void;
  onInput?: () => void;
};

const MAX_SHOWN = 50;

export function TagInput({
  id,
  value,
  onChange,
  suggestions = [],
  placeholder,
  maxItems = 20,
  maxLength = 80,
  maxJoinedLength,
  restrict = false,
  normalize,
  itemLabel = "entry",
  itemsLabel,
  disabled,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  "data-field-state": fieldState,
  onBlur,
  onInput,
}: TagInputProps) {
  const listId = useId();
  const messageId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  /** Set when the user tried to add the draft; shows "not on the list" issues, which would be noise while typing. */
  const [attempted, setAttempted] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const rules: TagRules = {
    label: itemLabel,
    plural: itemsLabel ?? `${itemLabel}s`,
    maxItems,
    maxLength,
    maxJoinedLength,
    allowed: restrict ? suggestions : undefined,
    normalize,
    suggestions,
  };
  const check = checkTagDraft(draft, value, rules);
  const issue = check.issue && (!check.onCommit || attempted) ? check.issue : null;

  const chosen = useMemo(() => new Set(value.map((v) => v.toLowerCase())), [value]);
  const filtered = useMemo(() => {
    const q = draft.trim().toLowerCase();
    const pool = suggestions.filter((s) => !chosen.has(s.toLowerCase()));
    const hits = q ? pool.filter((s) => s.toLowerCase().includes(q)) : pool;
    // Words that start with what was typed first.
    return [...hits.filter((s) => s.toLowerCase().startsWith(q)), ...hits.filter((s) => !s.toLowerCase().startsWith(q))].slice(0, MAX_SHOWN);
  }, [draft, suggestions, chosen]);
  const listOpen = open && !disabled && filtered.length > 0 && value.length < maxItems;
  const activeIndex = listOpen && active < filtered.length ? active : -1;

  /** Adds one entry; returns false (and shows why) when it can't be added. */
  function add(raw: string, current = value): string[] | null {
    const res = checkTagDraft(raw, current, rules);
    if (!res.value) {
      setAttempted(true);
      return null;
    }
    const next = [...current, res.value];
    onChange(next);
    setAnnouncement(`Added ${res.value}.`);
    return next;
  }
  function commitDraft(): boolean {
    if (!draft.trim()) return false;
    const next = add(draft);
    if (!next) return false;
    setDraft("");
    setAttempted(false);
    setActive(-1);
    return true;
  }
  function remove(index: number) {
    const gone = value[index];
    onChange(value.filter((_, i) => i !== index));
    setAnnouncement(`Removed ${gone}.`);
    inputRef.current?.focus();
  }
  function pick(s: string) {
    if (add(s)) {
      setDraft("");
      setAttempted(false);
      setActive(-1);
    }
    inputRef.current?.focus();
  }
  /** Several entries at once ("FVG, OTE"): adds each one that is valid; what can't be added stays in the input. */
  function addMany(parts: string[]) {
    let current = value;
    const left: string[] = [];
    for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
      const res = checkTagDraft(p, current, rules);
      if (res.value) current = [...current, res.value];
      else if (!res.issue || res.issue.severity !== "warning") left.push(p); // duplicates are simply skipped
    }
    if (current !== value) {
      onChange(current);
      setAnnouncement(`Added ${current.slice(value.length).join(", ")}.`);
    }
    setDraft(left.join(", "));
    setAttempted(left.length > 0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (activeIndex >= 0) pick(filtered[activeIndex]);
      else commitDraft();
    } else if (e.key === ",") {
      e.preventDefault();
      commitDraft();
    } else if (e.key === "Backspace" && draft === "" && value.length) {
      e.preventDefault();
      remove(value.length - 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (filtered.length ? (a + 1) % filtered.length : -1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (filtered.length ? (a <= 0 ? filtered.length - 1 : a - 1) : -1));
    } else if (e.key === "Escape" && listOpen) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }
  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData("text");
    if (!/[,\n;]/.test(text)) return;
    e.preventDefault();
    addMany(`${draft}${text}`.split(/[,\n;]/));
  }

  const state = invalid ? "error" : issue ? (issue.severity === "warning" ? "warning" : "error") : fieldState;
  const describedByIds = [describedBy, issue ? messageId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="relative">
      <div
        className={cx(
          "flex min-h-10 w-full cursor-text flex-wrap items-center gap-1.5 border bg-paper px-2 py-1.5 transition-colors focus-within:border-ink",
          state === "error"
            ? "border-error shadow-[inset_0_-2px_0_var(--error)]"
            : state === "warning"
              ? "border-warning shadow-[inset_0_-2px_0_var(--warning)]"
              : state === "ok"
                ? "border-ok"
                : "border-rule-soft hover:border-muted",
          disabled && "pointer-events-none opacity-50",
        )}
        onMouseDown={(e) => {
          // Clicking the box (not a chip's ×) puts the cursor in the input.
          if (e.target === e.currentTarget) {
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
      >
        {value.length ? (
          <ul className="contents" aria-label={`${ariaLabel ?? "Chosen"}: ${value.length}`}>
            {value.map((v, i) => (
              <li key={`${v}-${i}`} className="inline-flex max-w-full items-center gap-1 border border-rule-soft bg-paper-2 py-0.5 pl-2 pr-0.5 text-[0.8125rem] text-ink">
                <span className="truncate">{v}</span>
                <button
                  type="button"
                  aria-label={`Remove ${v}`}
                  disabled={disabled}
                  onClick={() => remove(i)}
                  className="flex size-5 shrink-0 items-center justify-center text-muted transition-colors hover:bg-paper hover:text-ink focus-visible:outline-1 focus-visible:outline-accent"
                >
                  <span aria-hidden>×</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          aria-invalid={state === "error" ? true : undefined}
          aria-describedby={describedByIds}
          disabled={disabled}
          value={draft}
          placeholder={value.length ? undefined : placeholder}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            const text = e.target.value;
            setOpen(true);
            setActive(-1);
            if (/[,;]/.test(text)) addMany(text.split(/[,;]/));
            else {
              setDraft(text);
              setAttempted(false);
            }
          }}
          onInput={onInput}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
            // Keep what was typed: add it when valid, else leave it with its message.
            if (draft.trim() && !commitDraft()) setAttempted(true);
            onBlur?.();
          }}
          // No unconditional `outline-none`: that killed the keyboard focus
          // ring entirely (the wrapping box's `focus-within:border-ink` is a
          // colour change only, not a substitute). `shadow-none!` still
          // overrides the global `input[aria-invalid="true"]` box-shadow
          // (globals.css) — the wrapping box already draws that state, and
          // this borderless 28px-tall input would show a stray shadow line.
          className="h-7 min-w-[8ch] flex-1 border-0 bg-transparent px-1 text-sm text-ink shadow-none! placeholder:text-muted/70"
        />
      </div>

      {listOpen ? (
        <ul id={listId} role="listbox" aria-label="Suggestions" className="absolute inset-x-0 top-full z-30 mt-1 max-h-60 overflow-auto border border-rule-soft bg-paper py-1 text-sm">
          {filtered.map((s, i) => (
            <li
              key={s}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === activeIndex}
              // Keep focus in the input so blur doesn't add the half-typed draft first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
              onMouseEnter={() => setActive(i)}
              className={cx("cursor-pointer px-3 py-1.5 text-ink", i === activeIndex ? "bg-paper-2" : "hover:bg-paper-2")}
            >
              {s}
            </li>
          ))}
        </ul>
      ) : null}

      {issue ? (
        <div id={messageId} role={issue.severity === "warning" ? "status" : "alert"} className="mt-1 text-[0.8125rem]">
          <IssueText
            issue={issue}
            onApply={(fix) => {
              if (add(fix)) {
                setDraft("");
                setAttempted(false);
              }
            }}
          />
        </div>
      ) : value.length >= maxItems ? (
        <p className="mt-1 text-[0.75rem] text-muted">
          {value.length} of {maxItems}: the most this field takes.
        </p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
