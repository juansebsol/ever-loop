import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/mona-sans/wdth.css";
import "./globals.css";
import { isDark, lightAt } from "../world/light.ts";

export const metadata: Metadata = { title: "EverLoop office", description: "Your team at work" };
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#dfe5e8" }, { media: "(prefers-color-scheme: dark)", color: "#141a24" }] };

/** The hours with daylight. */
const DAY = Array.from({ length: 24 * 20 }, (_, i) => i / 20).filter((hour) => !isDark(lightAt(hour)));
/** Day or night is known before anything is drawn, so that it does not change while the office opens. See `useLight`. */
const LIGHT = `{const d=new Date,h=d.getHours()+d.getMinutes()/60;document.documentElement.dataset.light=localStorage.getItem("office light")??(h>=${DAY[0]}&&h<=${DAY.at(-1)}?"day":"night")}`;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LIGHT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
