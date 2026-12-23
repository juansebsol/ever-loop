import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/mona-sans/wdth.css";
import "./globals.css";

export const metadata: Metadata = { title: "EverLoop office", description: "Your team at work" };
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#dfe5e8" }, { media: "(prefers-color-scheme: dark)", color: "#141a24" }] };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
