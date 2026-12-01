import Link from "next/link";

/** Numbered pagination with previous/next. `makeHref(page)` builds each URL. */
export function Pagination({ page, pages, makeHref }: { page: number; pages: number; makeHref: (page: number) => string }) {
  if (pages <= 1) return null;
  const nums = new Set<number>([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const list = [...nums].sort((x, y) => x - y);
  const items: (number | "gap")[] = [];
  list.forEach((n, i) => {
    if (i && n - list[i - 1] > 1) items.push("gap");
    items.push(n);
  });

  return (
    <nav aria-label="Pagination" className="mt-16 flex items-center justify-between gap-4 border-t border-ink pt-4">
      {page > 1 ? (
        <Link href={makeHref(page - 1)} rel="prev" className="label hover:text-accent">
          ← Newer
        </Link>
      ) : (
        <span className="label text-muted/50">← Newer</span>
      )}
      <ol className="flex items-center gap-1">
        {items.map((it, i) =>
          it === "gap" ? (
            <li key={`gap-${i}`} className="meta px-1">
              …
            </li>
          ) : (
            <li key={it}>
              <Link
                href={makeHref(it)}
                aria-current={it === page ? "page" : undefined}
                className={`meta tabular inline-flex size-8 items-center justify-center ${it === page ? "bg-ink text-paper" : "text-ink hover:bg-paper-2"}`}
              >
                {it}
              </Link>
            </li>
          ),
        )}
      </ol>
      {page < pages ? (
        <Link href={makeHref(page + 1)} rel="next" className="label hover:text-accent">
          Older →
        </Link>
      ) : (
        <span className="label text-muted/50">Older →</span>
      )}
    </nav>
  );
}

export function parsePage(value: string | string[] | undefined): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}
