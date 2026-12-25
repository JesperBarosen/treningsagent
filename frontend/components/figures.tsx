/** A big number such as "5:31" or "14.2": tabular digits (the parent sets
 *  tabular-nums), with its colons and points at their own proportional width,
 *  since Figtree's tabular forms widen them ("5 : 31"). */
export function Figures({ children }: { children: string }) {
  return (
    <>
      {children.split(/([:.])/).map((part, i) =>
        part === ":" || part === "." ? (
          <span key={i} data-separator="" className="[font-variant-numeric:normal]">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}
