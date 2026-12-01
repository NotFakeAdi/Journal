/** "Chrome on Windows"-style label for a session list; never the full user-agent string. Pure. */
export function describeUserAgent(ua: string | null | undefined): string {
  const s = ua ?? "";
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /Firefox\//.test(s)
      ? "Firefox"
      : /Chrome\//.test(s)
        ? "Chrome"
        : /Safari\//.test(s)
          ? "Safari"
          : "Unknown browser";
  const os = /Windows/.test(s)
    ? "Windows"
    : /iPhone|iPad/.test(s)
      ? "iOS"
      : /Android/.test(s)
        ? "Android"
        : /Mac OS X/.test(s)
          ? "macOS"
          : /Linux/.test(s)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}
