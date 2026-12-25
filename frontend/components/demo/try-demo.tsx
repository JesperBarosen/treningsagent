import { BUTTON, BUTTON_LOOK } from "@/components/button-look";

/** The way into the demo from the pages a stranger lands on. A plain anchor, so
 *  the page loads anew: nothing a signed-in visit kept in memory comes along. */
export function TryDemo({ variant = "primary", wide = true }: { variant?: "primary" | "text"; /** As wide as its box. */ wide?: boolean }) {
  return (
    <a href="/demo" className={`${BUTTON} ${BUTTON_LOOK[variant]} ${wide ? "w-full" : ""}`}>
      Try the demo
    </a>
  );
}
