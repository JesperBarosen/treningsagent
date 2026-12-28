"use client";

import { STEP_SENTENCES, STEP_TITLE } from "@/app/privacy/words";
import Link from "./app-link";
import { BigTitle } from "./big-number";
import { PageHeader } from "./page-header";
import { Button } from "./states";

/** What happens with what the user writes, before the first message (app/chat.tsx). It stands where
 *  Coach stands, with no message box, so nothing can be sent until the button is tapped. The words
 *  scroll where the screen is too low for them; the button and the way to the whole text stay in view.
 *  With large text on a small screen they would get a slit, so there the whole step scrolls. */
export function DataStep({ onDone }: { onDone: () => void }) {
  return (
    <div className="fixed inset-x-0 top-(--top-menu-h) z-10 flex h-[calc(100dvh-var(--top-menu-h))] flex-col [container-type:size] pb-tab-bar max-md:page-ground">
      <div className="mx-auto flex min-h-0 w-full max-w-content flex-1 flex-col [@container(max-height:20rem)]:overflow-y-auto">
        <div className="flex-none px-5 pb-1 sm:px-6">
          <PageHeader title="Coach" />
        </div>
        {/* In the tab order, so a keyboard can scroll it. */}
        <div tabIndex={0} role="group" aria-label={STEP_TITLE} data-testid="data-step-words" className="min-h-0 flex-1 overflow-y-auto overscroll-contain [@container(max-height:20rem)]:flex-none [@container(max-height:20rem)]:overflow-visible px-5 pt-3 pb-3 sm:px-6">
          <BigTitle as="h2">{STEP_TITLE}</BigTitle>
          <div className="mt-4 flex flex-col gap-2">
            {STEP_SENTENCES.map((s) => (
              <p key={s}>{s}</p>
            ))}
          </div>
        </div>
        <div className="flex flex-none flex-col items-center px-5 pt-2 sm:px-6">
          <Button className="w-full" onClick={onDone}>
            I understand
          </Button>
          <Link href="/privacy?from=coach" className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]">
            Read all about your data
          </Link>
        </div>
      </div>
    </div>
  );
}
