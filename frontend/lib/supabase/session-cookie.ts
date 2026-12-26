/** Whether someone is signed in, as far as the browser can tell. The cookie is only
 *  looked for, never read. It can come in parts (.0, .1), and the one that waits for
 *  an email link (…-code-verifier) is no session. */
export const hasSession = (): boolean => /(?:^|; )sb-[^=]*-auth-token(?:\.\d+)?=/.test(document.cookie);

/** Removes the session and what waits for an email link, in all their parts. The names
 *  and the path are those of @supabase/ssr. */
export function clearSessionCookies(): void {
  for (const cookie of document.cookie.split("; ")) {
    const name = cookie.split("=")[0];
    if (/^sb-.*-auth-token/.test(name)) document.cookie = `${name}=; path=/; max-age=0`;
  }
}
