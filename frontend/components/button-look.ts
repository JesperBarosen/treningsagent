// How a button looks (DESIGN.md, "Inputs and controls"): for Button and ButtonLink
// in states.tsx, and for the plain links of the pages a stranger sees, which
// must not load the app (components/demo/try-demo.tsx, app/welcome).

export const BUTTON_LOOK = {
  // Disabled: sunken with faint text, never a muddy half-transparent accent.
  primary: "rounded-md bg-accent px-5 py-4 text-lg leading-6 font-semibold text-on-accent hover:opacity-90 disabled:bg-sunken disabled:text-faint disabled:inset-ring disabled:inset-ring-line disabled:hover:opacity-100",
  outline: "rounded-md border border-control min-h-12 px-4 py-2 text-[1.0625rem] leading-6 font-medium text-ink hover:bg-sunken disabled:border-line disabled:text-faint",
  text: "rounded-md px-3 text-base font-medium text-ink underline decoration-control decoration-1 underline-offset-[5px] hover:decoration-ink disabled:text-faint disabled:no-underline",
  danger: "rounded-md px-3 text-base font-medium text-danger underline decoration-1 underline-offset-[5px] disabled:opacity-40",
};

// A word on a button never breaks, also in a card where a long name may.
export const BUTTON = "inline-flex min-h-11 items-center justify-center gap-2 text-center [overflow-wrap:normal] transition";
