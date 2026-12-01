import type { Metadata } from "next";
import { ColoursView } from "./colours-view";

export const metadata: Metadata = { title: "Colours" };

/** The palette picker (feat/palette-picker), from the You tab. */
export default function ColoursPage() {
  return (
    <div className="mx-auto max-w-content">
      <ColoursView />
    </div>
  );
}
