import { redirect } from "next/navigation";
import { Suspense } from "react";

/** The forex trade list is the combined history filtered to forex. */
export default function ForexTradesPage({ searchParams }: PageProps<"/forex/trades">) {
  return (
    <Suspense>
      <Redirect searchParams={searchParams} />
    </Suspense>
  );
}

async function Redirect({ searchParams }: Pick<PageProps<"/forex/trades">, "searchParams">) {
  const sp = await searchParams;
  const params = new URLSearchParams({ assetClass: "forex" });
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v && k !== "assetClass" && k !== "publication") params.set(k, v);
  return redirect(`/trades?${params}`);
}
