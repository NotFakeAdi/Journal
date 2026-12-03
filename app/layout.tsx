import type { Metadata, Viewport } from "next";
import { fontVariables } from "./fonts";
import { MOTION_BOOT_SCRIPT } from "@/lib/ui/motion-preference";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Journal", template: "%s · Journal" },
  description: "A private trading journal.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#1f1e1c", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={fontVariables} data-motion="system" suppressHydrationWarning>
      <head>
        {/* Applies the saved motion preference before first paint. */}
        <script dangerouslySetInnerHTML={{ __html: MOTION_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
