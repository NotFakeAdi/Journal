/**
 * Route transition. A template (unlike a layout) remounts on every navigation,
 * so the CSS keyframe replays without reading the pathname — which would block
 * prerendering. The global prefers-reduced-motion rule turns the animation off.
 */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return <div className="animate-[journal-page-in_0.22s_cubic-bezier(0.2,0.7,0.1,1)_both]">{children}</div>;
}
