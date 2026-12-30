import type { Metadata } from "next";
import { ImportView } from "./import-view";

export const metadata: Metadata = { title: "Import my plan" };

/** A plan the user already follows: paste it, hold each session against their own words, correct
 *  it, accept it. Opened from Plan. */
export default function ImportPage() {
  return <ImportView />;
}
