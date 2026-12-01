import { redirect } from "next/navigation";
import { Suspense } from "react";

/** The crypto trade list is the combined history filtered to crypto. */
export default function CryptoTradesPage({ searchParams }: PageProps<"/crypto/trades">) {
  return (
    <Suspense>
      <Redirect searchParams={searchParams} />
    </Suspense>
  );
}

async function Redirect({ searchParams }: Pick<PageProps<"/crypto/trades">, "searchParams">) {
  const sp = await searchParams;
  const params = new URLSearchParams({ assetClass: "crypto" });
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v && k !== "assetClass" && k !== "publication") params.set(k, v);
  return redirect(`/trades?${params}`);
}
