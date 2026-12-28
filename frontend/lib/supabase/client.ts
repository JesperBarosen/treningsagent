import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isDemo } from "../demo/mode";
import { IS_APP } from "../is-app";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./config";
import { appCookies } from "./cookie-jar";
import { sessionUserId } from "./session-cookie";

let client: SupabaseClient | undefined;

/** The browser's Supabase client. The session lives in cookies, so proxy.ts
 *  and route handlers see the same user. */
export function supabaseBrowser(): SupabaseClient {
  // A screen the demo shows must not reach a signed-in user's data by accident.
  if (isDemo()) throw new Error("No Supabase in the demo.");
  client ??= createBrowserClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, IS_APP ? { cookies: appCookies } : undefined);
  return client;
}

/** The signed-in user's id, or null when signed out. From the cookie: the library asks
 *  the server for a new token first when the old one has expired. */
export async function currentUserId(): Promise<string | null> {
  // The demo's chat is kept under this id, in memory only (lib/demo/storage.ts).
  if (isDemo()) return "demo";
  const id = sessionUserId();
  if (id) return id;
  const { data } = await supabaseBrowser().auth.getSession();
  return data.session?.user.id ?? null;
}

/** The current access token for the backend. Null when signed out, and also when a new
 *  one could not be fetched: then the session is still there (hasSession). */
export async function accessToken(): Promise<string | null> {
  if (isDemo()) return null;
  const { data } = await supabaseBrowser().auth.getSession();
  return data.session?.access_token ?? null;
}
