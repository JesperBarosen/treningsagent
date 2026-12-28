import { cookieText, removeCookie } from "./cookie-jar";

/** The id in the session cookie: whose training this device may show. It asks nobody, so
 *  it also works with no network and with a token that has expired. It proves nothing: the
 *  API checks the token of every request. */
export function sessionUserId(): string | null {
  const parts = cookieText()
    .split("; ")
    .map((c) => /^sb-[^=]*-auth-token(?:\.(\d+))?=(.*)$/.exec(c))
    .filter((m) => m !== null)
    .sort((a, b) => Number(a[1] ?? 0) - Number(b[1] ?? 0));
  try {
    const value = parts.map((m) => decodeURIComponent(m[2])).join("");
    const json = value.startsWith("base64-") ? atob(value.slice(7).replaceAll("-", "+").replaceAll("_", "/")) : value;
    const id: unknown = JSON.parse(json).user?.id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null; // no session, or one that is only half written
  }
}

/** Whether someone is signed in, as far as the browser can tell. The cookie is only
 *  looked for here, not read. It can come in parts (.0, .1), and the one that waits for
 *  an email link (…-code-verifier) is no session. */
export const hasSession = (): boolean => /(?:^|; )sb-[^=]*-auth-token(?:\.\d+)?=/.test(cookieText());

/** Removes the session and what waits for an email link, in all their parts. The names
 *  and the path are those of @supabase/ssr. */
export function clearSessionCookies(): void {
  for (const cookie of cookieText().split("; ")) {
    const name = cookie.split("=")[0];
    if (/^sb-.*-auth-token/.test(name)) removeCookie(name);
  }
}
