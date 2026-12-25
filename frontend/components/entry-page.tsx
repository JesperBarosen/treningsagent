import type { ReactNode, Ref } from "react";
import { BigTitle } from "./big-number";
import { Wordmark } from "./logo";

/** A page for someone who is not in the app: sign-in and the closed beta. The
 *  name at the top, the page's sentence, and what to do at the bottom, where the
 *  thumb is. On a wide screen it is one block in the middle. */
export function EntryPage({ title, titleRef, children, actions }: { title: string; titleRef?: Ref<HTMLDivElement>; children: ReactNode; actions: ReactNode }) {
  return (
    // The room that <main> keeps for the menu is taken back: there is no menu here.
    <div className="mx-auto -mb-[calc(var(--tab-bar-h)+env(safe-area-inset-bottom))] flex min-h-dvh max-w-sm flex-col gap-8 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] md:justify-center">
      <Wordmark />
      {/* Takes the focus when the page changes under a button that is gone. */}
      <div ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="mt-auto flex flex-col gap-4 outline-none md:mt-0">
        <BigTitle>{title}</BigTitle>
        {children}
      </div>
      <div className="mt-auto flex flex-col gap-4 md:mt-0">{actions}</div>
    </div>
  );
}
