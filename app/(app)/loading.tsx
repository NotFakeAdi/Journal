import { Bone, HeaderSkeleton, StatStripSkeleton, TableSkeleton } from "@/components/ui/skeletons";

/**
 * Route-segment fallback for `/(app)` pages while their own data streams
 * in. Most pages define a tighter, page-shaped skeleton themselves inside a
 * local `<Suspense>`; this one only shows for the moment before that local
 * boundary takes over (segment navigation), so it's intentionally generic.
 */
export default function AppLoading() {
  return (
    <div className="space-y-8" aria-hidden>
      <HeaderSkeleton />
      <StatStripSkeleton />
      <Bone className="h-64 w-full" />
      <TableSkeleton rows={6} />
    </div>
  );
}
