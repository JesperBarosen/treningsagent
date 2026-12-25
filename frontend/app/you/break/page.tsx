import type { Metadata } from "next";
import { BreakView } from "./break-view";

export const metadata: Metadata = { title: "Take a break" };

export default function BreakPage() {
  return (
    <div className="mx-auto max-w-content">
      <BreakView />
    </div>
  );
}
