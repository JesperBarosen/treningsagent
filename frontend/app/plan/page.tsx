import type { Metadata } from "next";
import { WIDE_PAGE } from "@/components/two-columns";
import { PlanView } from "./plan-view";

export const metadata: Metadata = { title: "Plan" };

/** The Plan tab: one week of the plan at a time. */
export default function PlanPage() {
  return (
    <div className={WIDE_PAGE}>
      <PlanView />
    </div>
  );
}
