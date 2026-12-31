"use client";

import { useSyncExternalStore } from "react";
import { BigTitle } from "@/components/big-number";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { hasSession } from "@/lib/supabase/session-cookie";
import { CONTACT_ADDRESS } from "./contact";
import { CLOSING, PARTS } from "./words";

const never = () => () => {};
const fromCoach = () => new URLSearchParams(window.location.search).get("from") === "coach";

/** The page about data, open with and without a sign-in. The menu is there for who is signed in
 *  (components/nav.tsx). The back button leads to where the visitor came from: You, the step in
 *  Coach, or the sign-in page. */
export function PrivacyView() {
  const signedIn = useSyncExternalStore(never, hasSession, () => false);
  const coach = useSyncExternalStore(never, fromCoach, () => false);
  return (
    <div className="flex flex-col gap-6 pb-12">
      <div>
        <PageHeader title="Privacy" back={!signedIn ? "/sign-in" : coach ? "/coach" : "/you"} />
        <div className="mt-3">
          <BigTitle as="p">Your data, in plain words</BigTitle>
        </div>
      </div>
      {PARTS.map((part, i) => (
        <LineSection key={part.label} label={part.label}>
          <div className="flex flex-col gap-2">
            {part.sentences.map((s) => (
              <p key={s}>{s}</p>
            ))}
            {i === 0 && <p className="[overflow-wrap:anywhere]">Contact: {CONTACT_ADDRESS}</p>}
          </div>
        </LineSection>
      ))}
      <p className="border-t border-line-strong pt-3 text-ink-muted">{CLOSING}</p>
    </div>
  );
}
