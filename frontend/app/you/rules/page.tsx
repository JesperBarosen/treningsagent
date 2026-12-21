import type { Metadata } from "next";
import { RulesView } from "./rules-view";

export const metadata: Metadata = { title: "Plan rules" };

export default function RulesPage() {
  return <RulesView />;
}
