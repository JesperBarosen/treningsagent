import { useEffect, useState } from "react";

/** Keeps the last non-null `value` around for `ms` after it turns null, so
 *  whatever shows it can animate out before it unmounts. `leaving` is true in
 *  that window. A new value while leaving takes over at once. */
export function usePresence<T>(value: T | null, ms: number): { shown: T | null; leaving: boolean } {
  const [last, setLast] = useState<T | null>(value);
  // Remember each new value during render (React's "adjust state on prop
  // change" pattern), so the first frame already has it.
  if (value !== null && value !== last) setLast(value);

  useEffect(() => {
    if (value !== null || last === null) return;
    const t = setTimeout(() => setLast(null), ms);
    return () => clearTimeout(t);
  }, [value, last, ms]);

  return { shown: value ?? last, leaving: value === null && last !== null };
}
