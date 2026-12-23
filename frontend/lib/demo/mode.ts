// The demo (/demo) is the real screens with a made-up athlete: no account, no
// network. This is the one place that decides whether we are in it. It reads
// the path, so a reload and a second tab are right, and a signed-in user's own
// pages are never affected. proxy.ts imports it too, so no browser code at the top.

export const isDemoPath = (pathname: string): boolean => pathname === "/demo" || pathname.startsWith("/demo/");

export const isDemo = (): boolean => typeof window !== "undefined" && isDemoPath(window.location.pathname ?? "");

/** An app path inside the demo: "/plan" -> "/demo/plan". Anything else is left alone. */
export function demoHref(href: string): string {
  if (!href.startsWith("/") || href.startsWith("//") || isDemoPath(href.split(/[?#]/)[0])) return href;
  // The demo has no You tab: the way back from the Dashboard is Today.
  if (href === "/you") return "/demo";
  return `/demo${/^\/($|[?#])/.test(href) ? href.slice(1) : href}`;
}
