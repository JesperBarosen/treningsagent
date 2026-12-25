import { isDemo } from "./demo/mode";
import { supabaseBrowser } from "./supabase/client";

/** The first word of a name in account metadata (`first_name`, `name`,
 *  `full_name` or `display_name`), else null. */
export function firstName(meta: Record<string, unknown> | null | undefined): string | null {
  for (const key of ["first_name", "name", "full_name", "display_name"]) {
    const value = meta?.[key];
    if (typeof value === "string" && value.trim()) return value.trim().split(/\s+/)[0];
  }
  return null;
}

/** The signed-in user from the local session (no network); any failure is null. */
async function sessionUser() {
  if (isDemo()) return null;
  try {
    const { data } = await supabaseBrowser().auth.getSession();
    return data.session?.user ?? null;
  } catch {
    return null;
  }
}

/** The signed-in user's first name when their account has one, else null.
 *  The app never asks for it and never guesses it from the email. */
export async function currentUserName(): Promise<string | null> {
  return firstName((await sessionUser())?.user_metadata);
}

/** The address the user is signed in with. */
export async function currentUserEmail(): Promise<string | null> {
  return (await sessionUser())?.email ?? null;
}
