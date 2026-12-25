"use client";

import dynamic from "next/dynamic";
import { Sheet } from "../ui/Opening.tsx";

// Everything here is drawn in the browser, from what the local server knows.
const Office = dynamic(() => import("../ui/Office.tsx").then((m) => m.Office), { ssr: false, loading: () => <Sheet /> });

export default function Page() {
  return <Office />;
}
