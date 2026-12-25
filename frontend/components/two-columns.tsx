import type { ReactNode } from "react";

/** A page that is one column on a phone and two on a wide screen (1024 px and
 *  up): what leads on the left, the list on the right, and the quiet rest under
 *  the lead. On a phone they follow each other in that reading order. It is
 *  `relative`, so words only for a screen reader never make the document longer. */
export function TwoColumns({ lead, main, rest }: { lead: ReactNode; main: ReactNode; rest?: ReactNode }) {
  return (
    <div className="relative flex min-w-0 flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:gap-y-6 lg:pt-4">
      <div className="flex min-w-0 flex-col gap-4 lg:gap-6">{lead}</div>
      <div className="flex min-w-0 flex-col gap-4 lg:row-span-2 lg:gap-6 lg:pl-6">{main}</div>
      {rest && <div className="flex min-w-0 flex-col gap-4 lg:gap-6">{rest}</div>}
    </div>
  );
}

/** The width of such a page: a reading column, then the menu's own width, so
 *  both start on the same line as the logo. */
export const WIDE_PAGE = "mx-auto max-w-content lg:max-w-[calc(var(--container-wide)-3rem)] lg:px-6";
