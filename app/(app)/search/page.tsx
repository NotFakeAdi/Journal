import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { TabBar, type TabBarItem } from "@/components/motion/tab-bar";
import { Bone } from "@/components/ui/skeletons";
import { Badge, EmptyState, PageHeader } from "@/components/ui/ui";
import { requireOwnerPage } from "@/lib/auth/dal";
import { searchJournal, type SearchResult, type SearchResultType } from "@/lib/journal/server/search";

export const metadata: Metadata = { title: "Search" };

const TYPES: { value: SearchResultType; label: string }[] = [
  { value: "trade", label: "Trades" },
  { value: "strategy", label: "Strategies & setups" },
  { value: "daily", label: "Daily journals" },
  { value: "review", label: "Reviews" },
];

const TYPE_BADGE: Record<SearchResultType, string> = {
  trade: "Trade",
  strategy: "Strategy",
  daily: "Daily",
  review: "Review",
};

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

export default function SearchPage({ searchParams }: PageProps<"/search">) {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Journal" title="Search" description="Trades, strategies & setups, daily journals and reviews — owner-only, nothing is public." />
      <Suspense fallback={<SearchSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function SearchSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <Bone className="h-11 w-full" />
      <Bone className="h-6 w-80" />
      <div className="space-y-3">
        {Array.from({ length: 5 }, (_, i) => (
          <Bone key={i} className="h-16 w-full" />
        ))}
      </div>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/search">["searchParams"] }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const q = first(sp.q).trim();
  const typeParam = first(sp.type);
  const type = TYPES.some((t) => t.value === typeParam) ? (typeParam as SearchResultType) : undefined;

  const results = q ? await searchJournal(q, { type, limit: 30 }) : [];

  function typeHref(value?: SearchResultType) {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (value) params.set("type", value);
    const qs = params.toString();
    return qs ? `/search?${qs}` : "/search";
  }

  const tabs: TabBarItem[] = [
    { key: "all", label: "All", href: typeHref(), active: !type },
    ...TYPES.map((t) => ({ key: t.value, label: t.label, href: typeHref(t.value), active: type === t.value })),
  ];

  return (
    <div className="space-y-6">
      <form action="/search" method="get" role="search" className="flex gap-2">
        <input
          type="search"
          name="q"
          id="search-query"
          defaultValue={q}
          placeholder="Search everything…"
          aria-label="Search query"
          autoFocus
          className="h-11 flex-1 border border-rule-soft bg-paper px-3 text-sm text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none"
        />
        {type ? <input type="hidden" name="type" value={type} /> : null}
        <button type="submit" className="h-11 border border-ink bg-ink px-5 text-sm font-medium text-paper hover:bg-ink-2">
          Search
        </button>
      </form>
      {/* Live, client-only note (search itself is a plain GET form) — no framework needed for one input listener. */}
      <p id="search-query-note" hidden aria-live="polite" className="-mt-4 text-[0.8125rem] text-muted">
        Type at least 2 characters for a useful search.
      </p>
      <script
        dangerouslySetInnerHTML={{
          __html: `(function(){
  var input = document.getElementById("search-query");
  var note = document.getElementById("search-query-note");
  if (!input || !note) return;
  function update() {
    var len = input.value.trim().length;
    note.hidden = !(len > 0 && len < 2);
  }
  input.addEventListener("input", update);
  update();
})();`,
        }}
      />

      <TabBar items={tabs} />

      {!q ? (
        <EmptyState title="Search your journal" description="Trade notes, lessons, daily journals, strategy write-ups and review reflections — all in one place." />
      ) : results.length === 0 ? (
        <EmptyState title="No matches" description={`Nothing found for "${q}". Try a shorter or different term.`} />
      ) : (
        <ul className="divide-y divide-rule-soft border-t border-ink">
          {results.map((r) => (
            <ResultRow key={`${r.type}:${r.id}`} result={r} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ResultRow({ result }: { result: SearchResult }) {
  return (
    <li className="py-4">
      <Link href={result.href} className="flex flex-col gap-1 hover:underline hover:underline-offset-4">
        <div className="flex items-center gap-2">
          <Badge tone="neutral">{TYPE_BADGE[result.type]}</Badge>
          <span className="font-medium text-ink">{result.title}</span>
          <span className="meta ml-auto">{result.date}</span>
        </div>
        {result.snippet ? <p className="text-sm text-muted">{result.snippet}</p> : null}
      </Link>
    </li>
  );
}
