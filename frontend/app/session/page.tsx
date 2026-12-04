import type { Metadata } from "next";
import { Suspense } from "react";
import { LiveView } from "./live-view";

export const metadata: Metadata = { title: "Session" };

/** The screen during a session: Start on Today or Plan opens it. Its clock
 *  reads Date.now(), so it renders in the browser only (cacheComponents
 *  refuses the current time during prerendering outside Suspense). */
export default function SessionPage() {
  return (
    <Suspense fallback={null}>
      <LiveView />
    </Suspense>
  );
}
