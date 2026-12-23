"use client";

import dynamic from "next/dynamic";

// Everything here is drawn in the browser, from what the local server knows.
const Office = dynamic(() => import("../ui/Office.tsx").then((m) => m.Office), { ssr: false, loading: () => <p className="opening">Opening the office</p> });

export default function Page() {
  return <Office />;
}
