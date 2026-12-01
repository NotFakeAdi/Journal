import Link from "next/link";
import { Eyebrow } from "@/components/ui/Eyebrow";
import { ACCOUNT_KIND_LABELS, FUNDING_LABELS, fundingSource, CHALLENGE_TYPE_LABELS, type AssetClass } from "@/lib/journal/constants";
import { getPublicAccounts } from "@/lib/journal/server/public";

const LABEL: Record<AssetClass, string> = { forex: "Forex", crypto: "Crypto" };

export async function AccountsListPage({ assetClass }: { assetClass: AssetClass }) {
  const accounts = await getPublicAccounts(assetClass);
  return (
    <>
      <header className="container-page pt-7 md:pt-10">
        <Eyebrow>{LABEL[assetClass]} journal</Eyebrow>
        <h1 className="headline mt-4 text-[2.4rem] leading-[0.98] sm:text-5xl">Accounts</h1>
      </header>
      <div className="container-page mt-8">
        {accounts.length ? (
          <ul className="divide-y divide-rule-soft border-y border-rule-soft">
            {accounts.map((a) => (
              <li key={a.slug} className="flex flex-wrap items-baseline justify-between gap-2 py-4">
                <div>
                  <Link href={`/journal/accounts/${a.slug}`} className="headline text-xl hover:text-accent hover:underline">
                    {a.nickname}
                  </Link>
                  <p className="meta mt-1 normal-case tracking-normal text-muted">
                    <span className="font-medium text-accent">{FUNDING_LABELS[fundingSource(a.accountKind)]}</span> ·{" "}
                    {ACCOUNT_KIND_LABELS[a.accountKind as keyof typeof ACCOUNT_KIND_LABELS] ?? a.accountKind} ·{" "}
                    {CHALLENGE_TYPE_LABELS[a.challengeType as keyof typeof CHALLENGE_TYPE_LABELS] ?? a.challengeType}
                    {a.firmName ? <> · {a.firmName}</> : null}
                  </p>
                </div>
                <span className="label border border-rule-soft px-2.5 py-1 text-muted">{a.status}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-20 text-center font-serif text-xl text-muted">No public accounts in this division yet.</p>
        )}
      </div>
    </>
  );
}
