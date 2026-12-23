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

/** The signed-in user's first name when their account has one, else null.
 *  The app never asks for it and never guesses it from the email. Reads the
 *  local session (no network); any failure is just "no name". */
export async function currentUserName(): Promise<string | null> {
  if (isDemo()) return null;
  try {
    const { data } = await supabaseBrowser().auth.getSession();
    return firstName(data.session?.user.user_metadata);
  } catch {
    return null;
  }
}
