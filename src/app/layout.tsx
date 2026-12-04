import type { Metadata } from "next";
import { Manrope, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { AppShell } from "@/components/shell/app-shell";
import { CommandPalette } from "@/components/command-palette";
import { Shortcuts } from "@/components/shortcuts";

const ui = Manrope({ variable: "--font-ui-src", subsets: ["latin"], weight: ["400", "500", "600"], display: "swap" });
// Self-hosted rather than fetched from Google like the other two, because document text uses
// italic and the italic axis cannot come through `next/font/google` here: it emits twelve faces
// whose src queries carry two entries each, and Turbopack's font replacer in Next 16.3.5 accepts
// exactly one -- `next/font/google queries have exactly one entry`, twelve times, and no build at
// all. These are the same two variable files Google serves for latin at 400-500, so the bytes and
// the upright rendering are unchanged; what is new is a real italic instead of a browser-slanted
// upright. OFL.txt beside them is the licence that redistributing them requires.
const doc = localFont({
  variable: "--font-doc-src",
  display: "swap",
  // `next/font/google` sizes the fallback metrics itself; a local font has to be told which
  // system face to measure against, and this is a serif read at length.
  adjustFontFallback: "Times New Roman",
  src: [
    { path: "./fonts/newsreader-latin.woff2", weight: "400 500", style: "normal" },
    { path: "./fonts/newsreader-latin-italic.woff2", weight: "400 500", style: "italic" },
  ],
});
const mono = Geist_Mono({ variable: "--font-mono-src", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: "Second Brain",
  description: "Personal capture, search, tasks, and meetings.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${ui.variable} ${doc.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-carbon text-fg font-ui">
        <AppShell>{children}</AppShell>
        <CommandPalette />
        <Shortcuts />
      </body>
    </html>
  );
}
