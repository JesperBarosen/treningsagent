/** Whether someone is signed in, as far as the browser can tell. The cookie is only
 *  looked for, never read. It can come in parts (.0, .1), and the one that waits for
 *  an email link (…-code-verifier) is no session. */
export const hasSession = (): boolean => /(?:^|; )sb-[^=]*-auth-token(?:\.\d+)?=/.test(document.cookie);
