"use client";

import dynamic from "next/dynamic";
import { Shutter } from "../ui/Shutter.tsx";

// Everything here is drawn in the browser, from what the local server knows.
const Office = dynamic(() => import("../ui/Office.tsx").then((m) => m.Office), { ssr: false, loading: () => <Shutter /> });

export default function Page() {
  return <Office />;
}
