"use client";

import { useRouter } from "next/navigation";
import { Segmented } from "@/components/motion";
import { ASSET_CLASS_LABELS, type AssetClass } from "@/lib/journal/constants";

const OPTIONS = (["forex", "crypto"] as const).map((a) => ({ value: a, label: ASSET_CLASS_LABELS[a] }));

/** Forex/Crypto switch for the /daily list: an animated `Segmented` that navigates, replacing the plain-link tablist. */
export function DailyAssetClassSwitch({ assetClass }: { assetClass: AssetClass }) {
  const router = useRouter();
  return <Segmented label="Asset class" value={assetClass} options={OPTIONS} onChange={(a) => router.push(`/daily?assetClass=${a}`)} />;
}
