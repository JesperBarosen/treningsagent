import { BUTTON, BUTTON_LOOK } from "@/components/button-look";

/** The way into the demo from the pages a stranger lands on. A plain anchor, so
 *  the page loads anew: nothing a signed-in visit kept in memory comes along. */
export function TryDemo({ variant = "primary" }: { variant?: "primary" | "text" }) {
  return (
    <a href="/demo" className={`${BUTTON} ${BUTTON_LOOK[variant]} w-full`}>
      Try the demo
    </a>
  );
}
