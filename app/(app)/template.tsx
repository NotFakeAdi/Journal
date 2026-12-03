/**
 * Route transition. A template (unlike a layout) remounts on every navigation,
 * so the CSS keyframe replays without reading the pathname — which would block
 * prerendering. Reduced motion (Settings → Appearance, or the OS) turns it off.
 */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  // motion-stagger: the page's sections rise in one after another (app/globals.css).
  return <div className="motion-stagger animate-[journal-page-in_0.22s_cubic-bezier(0.2,0.7,0.1,1)_both]">{children}</div>;
}
