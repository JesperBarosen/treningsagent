"use client";

import { useEffect } from "react";
import { isDemo } from "@/lib/demo/mode";
import { isMissingFile, reportCrash } from "@/lib/report";
import { BigTitle } from "./big-number";
import { BUTTON, BUTTON_LOOK } from "./button-look";
import { Button } from "./states";

/** A page that crashed: calm words and two ways on. The crash is told to the maintainer
 *  (lib/report.ts), without anything from the page. */
export function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportCrash(error, true), [error]);
  // Only a full page load asks for a missing file again.
  const missing = isMissingFile(error);
  return (
    <div role="alert" className="mx-auto flex max-w-sm flex-col gap-8 pt-[max(2rem,env(safe-area-inset-top))] pb-8">
      <div className="flex flex-col gap-4">
        <BigTitle>{missing ? "This page did not load" : "This page stopped working"}</BigTitle>
        <p className="text-lg">
          {missing ? "Check your connection, then try again." : "It is a fault in the app, not something you did."} What you have saved is still there.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <Button onClick={() => (missing ? window.location.reload() : retry())}>Try again</Button>
        {/* A full page load: the app starts anew, also when the fault stays in its memory. */}
        <a href={isDemo() ? "/demo" : "/"} className={`${BUTTON} ${BUTTON_LOOK.text} self-center`}>
          Go to Today
        </a>
      </div>
    </div>
  );
}
