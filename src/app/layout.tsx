import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import type { ReactNode } from "react";
import "./globals.css";

// Inter is bundled from @fontsource (no network fetch at build or runtime): works offline.

export const metadata: Metadata = {
  title: "Tallyo",
  description: "Every sale, shift, and ledger in one tally.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#050605",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
