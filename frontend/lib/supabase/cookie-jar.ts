// Where the session's cookies are. On the website: the browser's own, so proxy.ts sees them too. The
// iPhone app has no server and its address (capacitor://localhost) keeps no cookies, so there they are
// in memory, and lib/app-session.ts keeps them in the Keychain.

import { IS_APP } from "../is-app";

type Cookie = { name: string; value: string; options?: { maxAge?: number } };

const jar = new Map<string, string>();
let changed = () => {};

/** As document.cookie gives them. */
export const cookieText = (): string => (IS_APP ? [...jar].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ") : document.cookie);

export function removeCookie(name: string): void {
  if (!IS_APP) document.cookie = `${name}=; path=/; max-age=0`;
  else if (jar.delete(name)) changed();
}

/** For Supabase's client in the app. */
export const appCookies = {
  getAll: () => [...jar].map(([name, value]) => ({ name, value })),
  setAll: (cookies: Cookie[]) => {
    for (const { name, value, options } of cookies) {
      if (options?.maxAge === 0 || !value) jar.delete(name);
      else jar.set(name, value);
    }
    changed();
  },
};

export const jarText = (): string => JSON.stringify([...jar]);

/** Puts back what was kept, and tells `onChange` of each change after that. */
export function fillJar(kept: string | null, onChange: () => void): void {
  changed = onChange;
  jar.clear();
  try {
    for (const [name, value] of JSON.parse(kept ?? "[]") as [unknown, unknown][]) {
      if (typeof name === "string" && typeof value === "string") jar.set(name, value);
    }
  } catch {
    jar.clear(); // half of a session is no session
  }
}
