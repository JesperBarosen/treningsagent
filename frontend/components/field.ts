// The one input style (DESIGN.md, "Inputs and controls"): 54 px tall, 8 px radius, a 1 px edge
// and no fill. Focus shows a 2 px accent ring. Every text field, number field,
// select and textarea uses these, so no page sets its own border colour on an
// input (tests/style-guard.test.ts).

/** A text, number, date or select field. */
export const FIELD =
  "block min-h-13.5 w-full min-w-0 rounded-md border border-control bg-transparent px-4 text-[1.0625rem] text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/** A multi-line field: the same look, with room for its lines. */
export const TEXTAREA = `${FIELD} resize-none py-3`;

/** A box that holds an input together with a unit or a button: the same look,
 *  and the ring shows while anything inside it has focus. Its input uses FIELD_BARE. */
export const FIELD_BOX =
  "flex min-h-13.5 min-w-0 items-center rounded-md border border-control focus-within:ring-2 focus-within:ring-accent";

/** An input inside FIELD_BOX: no edge or ring of its own. */
export const FIELD_BARE =
  "min-h-13 w-full min-w-0 flex-1 bg-transparent px-4 text-[1.0625rem] text-ink placeholder:text-ink-muted focus-visible:outline-none";

/** The small label above a field (section-label). */
export const LABEL = "section-label mb-2 block";

/** Helper text under a field: muted, one or two short sentences. */
export const HELP = "mt-1 text-meta text-ink-muted";

/** A field that leads its page: thin and large, on a line (the search in Exercises). */
export const FIELD_LEAD =
  "block min-h-13.5 w-full min-w-0 rounded-sm border-b border-line-strong bg-transparent py-2 text-title font-light tracking-[-0.03em] text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
