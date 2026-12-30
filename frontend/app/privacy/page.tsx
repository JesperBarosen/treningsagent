import type { Metadata } from "next";
import { PrivacyView } from "./privacy-view";

export const metadata: Metadata = { title: "Privacy" };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-content">
      <PrivacyView />
    </div>
  );
}
