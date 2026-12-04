import type { Metadata } from "next";
import { LiveView } from "./live-view";

export const metadata: Metadata = { title: "Session" };

/** The screen during a session: Start on Today or Plan opens it. */
export default function SessionPage() {
  return <LiveView />;
}
