import type { Metadata } from "next";
import { Chat } from "../chat";

export const metadata: Metadata = { title: "Coach" };

/** Coach has its own page since Today became the start page (#183). */
export default function CoachPage() {
  return (
    <div className="mx-auto max-w-content">
      <Chat />
    </div>
  );
}
