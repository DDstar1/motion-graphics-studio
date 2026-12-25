"use client";

import dynamic from "next/dynamic";
import type { StudioRoute } from "@/lib/studio-route";
import { markStudioReady, traceStudioRequest } from "@/lib/studio-performance";
import StudioLoadingShell from "./studio-loading-shell";

const Studio = dynamic(() => {
  markStudioReady("module-requested");
  return traceStudioRequest("module-load", import("./studio"));
}, { ssr: false, loading: () => <StudioLoadingShell /> });

export default function StudioEntry({ initialRoute }: { initialRoute?: StudioRoute }) {
  return <Studio initialRoute={initialRoute} />;
}
