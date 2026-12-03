"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "@/components/ui/format";
import { useFocusMode } from "@/components/ui/focus-mode";
import { AnimatedModal } from "@/components/motion/modal-transition";
import { Spinner } from "@/components/ui/ui";
import { searchJournalAction } from "@/lib/journal/actions/search";
import { logoutAction } from "@/lib/auth/actions";
import { MANAGE_NAV, PRIMARY_NAV } from "@/components/shell/nav-data";
import { fuzzyFilter } from "./fuzzy";
import { subscribeCommandPaletteOpen } from "./palette-store";
import type { SearchResult, SearchResultType } from "@/lib/journal/server/search";

type StaticEntry = { id: string; group: string; label: string; hint?: string; run: (router: ReturnType<typeof useRouter>) => void };

const RESULT_GROUP_LABEL: Record<SearchResultType, string> = {
  trade: "Trades",
  strategy: "Strategies & setups",
  daily: "Daily journals",
  review: "Reviews",
};

/** Today's date in the browser's time zone. Read at click time, never during render (prerendering has no "now"). */
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function goTo(href: string) {
  return (router: ReturnType<typeof useRouter>) => router.push(href);
}

function buildStaticEntries(focusModeActive: boolean): StaticEntry[] {
  const nav: StaticEntry[] = [...PRIMARY_NAV, ...MANAGE_NAV].map((item) => ({
    id: `nav:${item.href}`,
    group: "Navigate",
    label: item.label,
    run: goTo(item.href),
  }));

  const actions: StaticEntry[] = [
    { id: "action:new-trade", group: "Quick actions", label: "New trade", run: goTo("/trades/new") },
    { id: "action:new-forex", group: "Quick actions", label: "New Forex trade", run: goTo("/forex/trades/new") },
    { id: "action:new-crypto", group: "Quick actions", label: "New Crypto trade", run: goTo("/crypto/trades/new") },
    { id: "action:daily-forex", group: "Quick actions", label: "Today's Forex journal", run: (router) => router.push(`/daily/forex/${todayKey()}`) },
    { id: "action:daily-crypto", group: "Quick actions", label: "Today's Crypto journal", run: (router) => router.push(`/daily/crypto/${todayKey()}`) },
    { id: "action:new-review", group: "Quick actions", label: "New weekly review", run: goTo("/reviews/new") },
    { id: "action:import", group: "Quick actions", label: "Import CSV", hint: "/import", run: goTo("/import") },
    { id: "action:export", group: "Quick actions", label: "Export backup", run: goTo("/export/backup") },
    {
      id: "action:focus",
      group: "Quick actions",
      label: focusModeActive ? "Turn off focus mode" : "Turn on focus mode",
      hint: "f",
      run: () => {
        /* handled specially below (needs the focus-mode API, not a route) */
      },
    },
    { id: "action:logout", group: "Quick actions", label: "Log out", run: () => {} },
  ];

  return [...actions, ...nav];
}

/**
 * Global command palette: Ctrl/Cmd+K (handled centrally in
 * components/shell/use-shortcuts.ts) or `openCommandPalette()` from
 * anywhere opens it. Fuzzy-filters navigation/actions locally and, for
 * anything two characters or longer, also fetches live search results
 * (debounced) grouped by type. Combobox/listbox ARIA pattern: the input is
 * the combobox, arrow keys move `aria-activedescendant` across every
 * visible option regardless of group.
 */
export function CommandPalette() {
  const router = useRouter();
  const focusMode = useFocusMode();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rawActiveIndex, setActiveIndex] = useState(0);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  // `AnimatedModal` (components/motion/modal-transition.tsx) doesn't return
  // focus to whatever opened it, so that's tracked and restored here.
  const openerRef = useRef<Element | null>(null);

  // Opening is triggered from elsewhere (Ctrl/Cmd+K, a nav search button) via
  // this pub/sub; the callback itself fires asynchronously from a DOM event,
  // not synchronously while the effect runs, so setting state here is a plain
  // event response, not a render-synchronising effect.
  useEffect(
    () =>
      subscribeCommandPaletteOpen((initialQuery) => {
        openerRef.current = document.activeElement;
        setQuery(initialQuery ?? "");
        setActiveIndex(0);
        setSearching((initialQuery ?? "").trim().length >= 2);
        setOpen(true);
      }),
    [],
  );

  // Only focuses the input on open — the derived "reset to closed" state
  // (query/results) is cleared in `close()` below instead of mirrored here.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open || query.trim().length < 2) return;
    const t = setTimeout(async () => {
      const res = await searchJournalAction({ query, limit: 5 });
      setSearching(false);
      setResults(res.ok ? res.data.results : []);
    }, 220);
    return () => clearTimeout(t);
  }, [query, open]);

  const staticEntries = useMemo(() => buildStaticEntries(focusMode.active), [focusMode.active]);
  const filteredStatic = useMemo(() => fuzzyFilter(staticEntries, query, (e) => `${e.label} ${e.hint ?? ""}`, 8), [staticEntries, query]);

  // `results` can lag behind a just-shortened query (the debounce above
  // leaves it as is); treating "too short to search" as the source of truth
  // for what to show avoids needing an effect to clear it.
  const resultGroups = useMemo(() => {
    const byType = new Map<SearchResultType, SearchResult[]>();
    if (query.trim().length < 2) return byType;
    for (const r of results) byType.set(r.type, [...(byType.get(r.type) ?? []), r]);
    return byType;
  }, [results, query]);

  function close() {
    setOpen(false);
    setQuery("");
    setResults([]);
    const opener = openerRef.current;
    if (opener instanceof HTMLElement) requestAnimationFrame(() => opener.focus());
  }

  function runStatic(entry: StaticEntry) {
    if (entry.id === "action:focus") {
      focusMode.toggle();
      close();
      return;
    }
    if (entry.id === "action:logout") {
      close();
      void logoutAction();
      return;
    }
    entry.run(router);
    close();
  }

  function runResult(r: SearchResult) {
    router.push(r.href);
    close();
  }

  // Flattened, in render order, for keyboard navigation — mirrors what's
  // actually rendered below. Holds data only (no closures): `runStatic`/
  // `runResult` read `openerRef` (via `close`), and a ref must only be read
  // from an event handler, not from inside a useMemo factory that runs
  // during render — so the Enter-key handler below resolves and calls them
  // itself, instead of invoking an `onSelect` built here.
  type FlatOption = { id: string; kind: "static"; entry: StaticEntry } | { id: string; kind: "result"; result: SearchResult };
  const flatOptions = useMemo<FlatOption[]>(() => {
    const opts: FlatOption[] = filteredStatic.map((e) => ({ id: e.id, kind: "static", entry: e }));
    for (const [, items] of resultGroups) {
      for (const r of items) opts.push({ id: `result:${r.type}:${r.id}`, kind: "result", result: r });
    }
    return opts;
  }, [filteredStatic, resultGroups]);

  // Clamp at render time (not via an effect): `activeIndex` itself only ever
  // changes from direct user input (arrow keys, hover), so the list shrinking
  // out from under a stale index is handled here, not by writing it back.
  const activeIndex = Math.min(rawActiveIndex, Math.max(0, flatOptions.length - 1));

  return (
    <AnimatedModal open={open} onClose={close} labelledBy={`${listboxId}-label`}>
      <div className="flex items-center gap-3 border-b border-rule-soft px-4">
        <span aria-hidden className="text-muted">
          ⌘K
        </span>
        <span id={`${listboxId}-label`} className="sr-only">
          Command palette
        </span>
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={flatOptions[activeIndex]?.id}
          aria-labelledby={`${listboxId}-label`}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSearching(e.target.value.trim().length >= 2);
          }}
          placeholder="Search trades, journals, strategies, or jump somewhere…"
          className="h-14 flex-1 bg-transparent font-sans text-sm text-ink placeholder:text-muted/70 focus:outline-none"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((i) => Math.min(flatOptions.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const opt = flatOptions[activeIndex];
              if (opt?.kind === "static") runStatic(opt.entry);
              else if (opt?.kind === "result") runResult(opt.result);
            } else if (e.key === "Escape") {
              close();
            }
          }}
        />
        {searching ? <Spinner className="text-muted" /> : null}
        <kbd className="meta hidden shrink-0 border border-rule-soft px-1.5 py-0.5 text-[0.625rem] sm:block">Esc</kbd>
      </div>

      <ul id={listboxId} role="listbox" aria-label="Command palette results" className="max-h-[60vh] overflow-y-auto p-2">
        {flatOptions.length === 0 ? (
          <li role="presentation" className="px-3 py-8 text-center text-sm text-muted">
            No matches.
          </li>
        ) : null}

        {groupBy(filteredStatic, (e) => e.group).map(([group, entries]) => (
          <li key={group} role="presentation">
            <p className="label px-3 pb-1 pt-3 text-muted/70">{group}</p>
            <ul role="group" aria-label={group}>
              {entries.map((entry) => {
                const idx = flatOptions.findIndex((o) => o.id === entry.id);
                return (
                  <li
                    key={entry.id}
                    id={entry.id}
                    role="option"
                    aria-selected={idx === activeIndex}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => runStatic(entry)}
                    className={cn("flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm", idx === activeIndex ? "bg-paper-2 text-ink" : "text-ink-2")}
                  >
                    <span>{entry.label}</span>
                    {entry.hint ? <span className="meta">{entry.hint}</span> : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}

        {[...resultGroups.entries()].map(([type, items]) => (
          <li key={type} role="presentation">
            <p className="label px-3 pb-1 pt-3 text-muted/70">{RESULT_GROUP_LABEL[type]}</p>
            <ul role="group" aria-label={RESULT_GROUP_LABEL[type]}>
              {items.map((r) => {
                const id = `result:${r.type}:${r.id}`;
                const idx = flatOptions.findIndex((o) => o.id === id);
                return (
                  <li
                    key={id}
                    id={id}
                    role="option"
                    aria-selected={idx === activeIndex}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => runResult(r)}
                    className={cn("cursor-pointer px-3 py-2 text-sm", idx === activeIndex ? "bg-paper-2 text-ink" : "text-ink-2")}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="truncate">{r.title}</span>
                      <span className="meta shrink-0">{r.date}</span>
                    </div>
                    {r.snippet ? <p className="mt-0.5 truncate text-xs text-muted">{r.snippet}</p> : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between border-t border-rule-soft px-4 py-2 text-xs text-muted">
        <span>↑↓ to move · Enter to select</span>
        <a href="/search" onClick={close} className="hover:text-ink hover:underline">
          Open full search →
        </a>
      </div>
    </AnimatedModal>
  );
}

function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return [...map.entries()];
}
