// The sign-in of the iPhone app, in the phone's Keychain (docs/ios-app.md). Read once at each start
// and each full page load, before anything is drawn (components/app-gate.tsx), and written after each change.
//
// The Keychain outlives the app: iOS keeps it when the app is deleted. So a mark in the app's own storage,
// which goes with the app, says that what is in the Keychain is from this install. Without the mark it is emptied.

import { fillJar, jarText } from "./supabase/cookie-jar";
import { hasSession } from "./supabase/session-cookie";

export type Store = { get(): Promise<string | null>; set(value: string): Promise<void>; remove(): Promise<void> };

export const MARK = "treningsagent.keychain";

/** On this phone only, while it is unlocked: not in iCloud, and not in a backup that another phone reads. */
async function keychain(): Promise<Store> {
  const { KeychainAccess, SecureStorage } = await import("@aparajita/capacitor-secure-storage");
  const key = "session";
  return {
    get: async () => {
      const value = await SecureStorage.get(key, false, false);
      return typeof value === "string" ? value : null;
    },
    set: (value) => SecureStorage.set(key, value, false, false, KeychainAccess.whenUnlockedThisDeviceOnly),
    remove: async () => void (await SecureStorage.remove(key, false)),
  };
}

/** A Keychain that does not answer must not leave the app empty, or a sign-in waiting. */
const PATIENCE_MS = 4000;
const inTime = <T>(answer: Promise<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the Keychain did not answer")), PATIENCE_MS);
    answer.then(resolve, reject).finally(() => clearTimeout(timer));
  });

let store: Store | null = null;
let writes: Promise<boolean> = Promise.resolve(true);

/** One after the other, and always what the jar holds then. */
function write(): void {
  writes = writes.then(async () => {
    try {
      if (hasSession()) {
        await inTime(store!.set(jarText()));
        localStorage.setItem(MARK, "1");
      } else {
        // The mark first: when the app is closed before the Keychain is empty, the next start empties it.
        localStorage.removeItem(MARK);
        await inTime(store!.remove());
      }
      return true;
    } catch {
      return false;
    }
  });
}

/** A sign-out on a page that could not read the Keychain changes nothing in the jar, so nothing would write. */
export const writeAnyway = write;

/** Whether the Keychain holds what the jar holds. Ask before a full page load, which reads it again. */
export const sessionKept = (): Promise<boolean> => writes;

/** A write can fail while the phone is locked. It is tried again when the app is back on the screen. */
const onShow = () => void (document.visibilityState === "visible" && writes.then((ok) => ok || write()));

/** Reads the session. A Keychain that can't be read gives none: the sign-in page follows. */
export async function startAppSession(own?: Store): Promise<void> {
  store = own ?? (await keychain());
  let kept: string | null = null;
  try {
    if (localStorage.getItem(MARK)) kept = await inTime(store.get());
    else await inTime(store.remove());
  } catch {}
  fillJar(kept, write);
  document.addEventListener("visibilitychange", onShow);
}

/** Where a start or a full page load belongs, when that is not the page itself. proxy.ts does this on the website. */
export function wayFrom(pathname: string, isPublic: boolean, isDemo: boolean): string | null {
  if (isDemo) return null;
  if (!hasSession()) return isPublic ? null : "/sign-in";
  return pathname === "/sign-in" || pathname === "/welcome" ? "/" : null;
}
