import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/gabarito";
import "./globals.css";

export const metadata: Metadata = { title: "EverLoop office", description: "Your team at work" };
export const viewport: Viewport = { themeColor: "#23695c" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
