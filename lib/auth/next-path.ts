/**
 * Where to go after the owner enters their code. Only same-origin relative
 * paths are honoured: "/trades?x=1" yes; "//evil.test", "/\\evil.test",
 * "https://…", "javascript:…", control characters and the entrance itself
 * fall back to the dashboard. Pure; client- and server-safe.
 */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string") return fallback;
  const next = value.trim();
  if (!next || next.length > 2048) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  // Browsers treat "\" like "/", so "/\evil.test" is protocol-relative too.
  if (next.includes("\\")) return fallback;
  // No control characters or whitespace (header splitting, "/ /evil" tricks).
  if (/[\u0000-\u001f\u007f\s]/.test(next)) return fallback;
  let parsed: URL;
  try {
    parsed = new URL(next, "http://journal.invalid");
  } catch {
    return fallback;
  }
  if (parsed.origin !== "http://journal.invalid") return fallback;
  const path = parsed.pathname;
  // Re-check after URL normalisation: "/.//evil.test" and "/%2e%2e//evil.test" normalise to "//evil.test".
  if (path.startsWith("//") || path.includes("\\")) return fallback;
  // Never bounce back to the entrance, a guest page or an asset route.
  if (path === "/enter" || path.startsWith("/enter/") || path.startsWith("/s/") || path.startsWith("/_next/")) return fallback;
  return `${path}${parsed.search}${parsed.hash}`;
}

/**
 * Keeps failed-entry responses at a roughly constant duration so the time a
 * response takes says nothing about why it failed.
 */
export async function padDuration(startedAt: number, minimumMs = 450): Promise<void> {
  const jitter = Math.floor(Math.random() * 80);
  const wait = minimumMs + jitter - (Date.now() - startedAt);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}
