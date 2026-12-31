"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { isDemo } from "@/lib/demo/mode";
import { isMissingFile, reportCrash } from "@/lib/report";
import { hasSession } from "@/lib/supabase/session-cookie";
import { BigTitle } from "./big-number";
import { BUTTON, BUTTON_LOOK } from "./button-look";

// This page is a part of every page, the landing page too, so it must not bring the sign-in library:
// the form is a file of its own, and the buttons take only their look (button-look.ts).
const FeedbackForm = dynamic(() => import("./feedback-form").then((m) => m.FeedbackForm));

/** A page that crashed: calm words and two ways on. The crash is told to the maintainer
 *  (lib/report.ts), without anything from the page. */
export function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportCrash(error, true), [error]);
  // Only a full page load asks for a missing file again.
  const missing = isMissingFile(error);
  const [telling, setTelling] = useState(false);
  // Only a signed-in user can send, and the demo sends nothing.
  const canTell = !missing && !isDemo() && hasSession();
  return (
    <div className="mx-auto flex max-w-sm flex-col gap-8 pt-[max(2rem,env(safe-area-inset-top))] pb-8">
      <div role="alert" className="flex flex-col gap-4">
        <BigTitle>{missing ? "This page did not load" : "This page stopped working"}</BigTitle>
        <p className="text-lg">
          {missing ? "Check your connection, then try again." : "It is a fault in the app, not something you did."} What you have saved is still there.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <button type="button" className={`${BUTTON} ${telling ? BUTTON_LOOK.outline : BUTTON_LOOK.primary}`} onClick={() => (missing ? window.location.reload() : retry())}>
          Try again
        </button>
        {/* A full page load: the app starts anew, also when the fault stays in its memory. */}
        <a href={isDemo() ? "/demo" : "/"} className={`${BUTTON} ${BUTTON_LOOK.text} self-center`}>
          Go to Today
        </a>
      </div>
      {canTell &&
        (telling ? (
          <section aria-label="Tell what happened" className="border-t border-line-strong pt-6">
            <FeedbackForm start="wrong" opened />
          </section>
        ) : (
          <button type="button" className={`${BUTTON} ${BUTTON_LOOK.outline}`} onClick={() => setTelling(true)}>
            Tell what happened
          </button>
        ))}
    </div>
  );
}
