/** The way into the demo from the pages a stranger lands on. A plain anchor, so
 *  the page loads anew: nothing a signed-in visit kept in memory comes along. */
export function TryDemo() {
  return (
    <a
      href="/demo"
      className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-control px-5 text-sm font-semibold text-ink"
    >
      Try the demo
    </a>
  );
}
