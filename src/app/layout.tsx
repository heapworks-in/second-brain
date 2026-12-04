import type { Metadata } from "next";
import { Manrope, Newsreader, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/shell/app-shell";
import { CommandPalette } from "@/components/command-palette";
import { Shortcuts } from "@/components/shortcuts";

const ui = Manrope({ variable: "--font-ui-src", subsets: ["latin"], weight: ["400", "500", "600"], display: "swap" });
// No `style: ["normal", "italic"]` on this one, though document text uses both. Asking for the
// italic axis makes next/font emit twelve faces whose src queries carry two entries each, and
// Turbopack's font replacer in Next 16.3.5 accepts exactly one -- `next/font/google queries have
// exactly one entry`, twelve times, and no build at all. It is not our bug and not our fix, so
// italic in a document is synthesised by the browser until it is: a slanted Newsreader rather
// than its real italic, which is a visible loss only inside document bodies. The way back to the
// real one is self-hosting the four woff2 files with `next/font/local`, which also takes the
// Google fetch out of the build -- worth doing deliberately rather than in a release hurry.
const doc = Newsreader({ variable: "--font-doc-src", subsets: ["latin"], weight: ["400", "500"], display: "swap" });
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
