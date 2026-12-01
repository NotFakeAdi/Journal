# Motion primitives

Lightweight motion system for the Graphite design. CSS transitions/keyframes
first; the `motion` package is used only where a shared-layout animation
genuinely needs it (an indicator sliding between two elements it has to
measure). Everything animates `transform`/`opacity` only. `prefers-reduced-motion`
is honoured two ways: globally (app/globals.css collapses every CSS
transition/animation duration to ~0), and in JS via `useReducedMotion()` for
the cases that branch on it (skip a spring, render the final frame instead
of animating to it).

No primitive here delays an interaction waiting for its own animation to
finish — clicks, submits and navigations are never gated on motion.

Import from `@/components/motion` (barrel) or the individual file.

## Primitives

- **`useReducedMotion()`** — hook, `boolean`. Mirrors `prefers-reduced-motion: reduce`.
- **`Segmented<T>({ options, value, onChange, label })`** — animated segmented control, `role="radiogroup"`, arrow/Home/End keys move the roving selection. Sliding fill uses a `motion` `layoutId` (justified: it has to glide between buttons of different widths).
- **`TabBar({ items })`** — `items: { key, label, href?, onClick?, active }[]`. Renders `<Link>` tabs when `href` is given, buttons otherwise; a sliding underline (same `layoutId` justification as `Segmented`).
- **`Collapsible({ title, open?, onOpenChange?, defaultOpen?, children })`** — expand/collapse card. Height animates via the CSS `grid-template-rows: 0fr → 1fr` trick, not a JS height measurement.
- **`AnimatedModal({ open, onClose, children, labelledBy?, describedBy? })`** — fade/scale entrance wrapper, portal-rendered. For full dialog semantics (focus trap, Escape, inert background) prefer `components/ui/ui.tsx`'s `<Dialog>`; reach for this only when you specifically want a `motion` enter/exit instead of the native `<dialog>`'s instant open.
- **`Drawer({ open, onClose, children, side?, title? })`** — slide-in sheet (mobile bottom nav, side panels). `side`: `"bottom" | "left" | "right"`.
- **`Skeleton({ className })`** — shimmering placeholder block (vs. `components/ui/skeletons.tsx`'s plain-pulse `<Bone>`).
- **`PulseDots({ label? })`**, **`BreathRing({ size? })`**, **`WaveBars({ bars? })`** — small pending indicators. `WaveBars` is reserved for genuine background activity (upload/import), not decoration.
- **`CountUp({ value, format?, durationMs? })`** — counts up to `value` once on mount only; a changed `value` prop jumps straight to the new final text rather than re-animating. The DOM text node always holds the exact formatted final value (visible to SSR/no-JS/reduced-motion and to screen readers via the wrapper's `aria-label`); only an `aria-hidden` inner span is rewritten mid-animation.
- **`ProgressRing({ value?, indeterminate?, size?, strokeWidth?, label? })`** — monochrome SVG ring; `value` 0–1, or `indeterminate` to spin (stops under reduced motion via `motion-reduce:animate-none`).
- **`ElasticSlider({ label, min, max, step, value, onChange, formatValue? })`** — a real `<input type="range">` (keyboard/forms/SR all native) with a spring-driven thumb overlay for a touch of overshoot while dragging.
- **`TextReveal({ children, delayMs? })`** — one-shot opacity/translate entrance (the `/enter` wordmark). No-ops under reduced motion.
- **`Magnetic({ children, strength? })`** — restrained hover attraction toward the cursor for a desktop CTA. No-ops under reduced motion or on any non-mouse pointer (so it's inert on touch).
- **`CoverFlow({ items })`** — `items: { id, src, alt }[]`. Centred, scaled screenshot browser; keyboard ←/→, drag-threshold swipe on touch, `loading="lazy"` images. Falls back to a plain horizontal strip (no transforms) under reduced motion.
- **`Lightbox({ images, index, onIndexChange, onClose })`** — full-screen viewer; keyboard ←/→/Esc, focus trap + focus restore to the opener, swipe on touch, tap-to-zoom (CSS `touch-action: pinch-zoom` for native pinch).
- **`UploadMorph({ state, progress?, idleLabel?, onClick })`** — a button that cross-fades idle → uploading (`WaveBars` + `ProgressRing`) → done/error.
- **`PageTransition({ children })`** — subtle fade/translate on route content, keyed by pathname. No-ops under reduced motion.

## Related, but not in this folder

- `components/ui/toast.tsx` — restyled Graphite toasts (success/error with icon, enter/exit via `motion`'s `AnimatePresence`).
- `components/ui/focus-mode.tsx` — `FocusModeProvider`, `FocusModeToggle`, `useFocusMode`: hides the app chrome and centres a writing column. Esc exits; persists per `sessionStorage` tab/session (not across browser restarts).
