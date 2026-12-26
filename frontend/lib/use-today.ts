import { useSyncExternalStore } from "react";
import { todayIso } from "./format";

/** The phone keeps the app open for days: look at the date again when it is back in view. */
function subscribe(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  window.addEventListener("focus", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
    window.removeEventListener("focus", onChange);
  };
}

/** The user's day. Null in the server's render, which can't know it, and while hydrating. */
export const useToday = (): string | null => useSyncExternalStore(subscribe, todayIso, () => null);
