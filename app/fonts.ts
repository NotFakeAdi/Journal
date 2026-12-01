import { IBM_Plex_Mono, Schibsted_Grotesk } from "next/font/google";

/** Schibsted Grotesk for everything; IBM Plex Mono for figures, prices and dates. Self-hosted at build time. */
export const grotesk = Schibsted_Grotesk({ subsets: ["latin"], variable: "--font-grotesk", display: "swap" });
export const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });
export const fontVariables = `${grotesk.variable} ${plexMono.variable}`;
