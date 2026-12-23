import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isDemo } from "../demo/mode";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./config";

let client: SupabaseClient | undefined;

/** The browser's Supabase client. The session lives in cookies, so proxy.ts
 *  and route handlers see the same user. */
export function supabaseBrowser(): SupabaseClient {
  // A screen the demo shows must not reach a signed-in user's data by accident.
  if (isDemo()) throw new Error("No Supabase in the demo.");
  client ??= createBrowserClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  return client;
}

/** The signed-in user's id, or null when signed out. Reads the local session (no network). */
export async function currentUserId(): Promise<string | null> {
  // The demo's chat is kept under this id, in memory only (lib/demo/storage.ts).
  if (isDemo()) return "demo";
  const { data } = await supabaseBrowser().auth.getSession();
  return data.session?.user.id ?? null;
}

/** The current access token for the backend, or null when signed out. */
export async function accessToken(): Promise<string | null> {
  if (isDemo()) return null;
  const { data } = await supabaseBrowser().auth.getSession();
  return data.session?.access_token ?? null;
}
