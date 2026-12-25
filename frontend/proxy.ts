import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isDemoPath } from "@/lib/demo/mode";
import { LANDING_PATH, PUBLIC_PATHS, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/config";

/** How long "/" waits for the check of the session. */
const PATIENCE_MS = 3000;

/** Refreshes the Supabase session cookie on every page request and sends
 *  signed-out visitors to /sign-in, or to the landing page at "/". The backend
 *  checks the token again on every API call, so this is only the first gate. */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // The demo has no account: no Supabase work, and no redirect.
  if (isDemoPath(pathname)) return NextResponse.next();
  // The landing page lives at "/". Its own address leads there, signed in or not.
  if (pathname === LANDING_PATH) return NextResponse.redirect(new URL("/", request.url));

  const refreshed = new Map<string, Parameters<NextResponse["cookies"]["set"]>>();
  const refreshedHeaders: Record<string, string> = {};
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet, headers) => {
        toSet.forEach(({ name, value, options }) => {
          request.cookies.set(name, value);
          refreshed.set(name, [name, value, options]);
        });
        Object.assign(refreshedHeaders, headers);
      },
    },
  });
  /** A refreshed session goes along with every answer. */
  const keep = (res: NextResponse) => {
    refreshed.forEach((cookie) => res.cookies.set(...cookie));
    Object.entries(refreshedHeaders).forEach(([key, value]) => res.headers.set(key, value));
    return res;
  };

  const session = await (pathname === "/" ? inTime(check(supabase)) : check(supabase));

  if (pathname === "/") {
    // Unsure means Today: it is an empty shell until the API has checked the
    // session itself, and nobody who is signed in gets stuck on the landing page.
    const res =
      session === "out"
        ? NextResponse.rewrite(Object.assign(request.nextUrl.clone(), { pathname: LANDING_PATH }), { request })
        : NextResponse.next({ request });
    keep(res);
    // Two pages share this address, so the browser may not show a kept one after
    // someone signs in or out. This leaves the CDN's own copy alone.
    res.headers.set("cache-control", "private, no-store");
    return res;
  }

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (session !== "in" && !isPublic) return keep(NextResponse.redirect(new URL("/sign-in", request.url)));
  if (session === "in" && pathname === "/sign-in") return keep(NextResponse.redirect(new URL("/", request.url)));
  return keep(NextResponse.next({ request }));
}

type SessionCheck = "in" | "out" | "unsure";

/** getClaims verifies the token's signature (against the project's JWKS), unlike
 *  getSession. No answer (no network, Supabase down, too many requests) is not a no. */
async function check(supabase: ReturnType<typeof createServerClient>): Promise<SessionCheck> {
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (data?.claims?.sub) return "in";
    const status = error?.status ?? 0;
    return error && (status < 400 || status === 429 || status >= 500) ? "unsure" : "out";
  } catch {
    return "unsure";
  }
}

async function inTime(answer: Promise<SessionCheck>): Promise<SessionCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<SessionCheck>((resolve) => {
    timer = setTimeout(() => resolve("unsure"), PATIENCE_MS);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

export const config = {
  // Every page, but not Next's own assets or files with an extension (favicon, images).
  // The dot must reach the regex escaped: "\." in a plain string is just "." (any
  // character), which made the proxy skip every page but "/". tests/proxy-matcher.test.ts
  matcher: ["/((?!_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)"],
};
