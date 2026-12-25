import { useEffect, useRef } from "react";

/** For a page that puts an editor in its own place and comes back from it: the new
 *  one starts at its top and takes the focus, since what was tapped is gone. Put
 *  the ref (and tabIndex -1) on the outermost element of both. */
export function usePageSwap<T extends HTMLElement>(editing: boolean) {
  const ref = useRef<T>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current === editing) return;
    was.current = editing;
    ref.current?.closest("main")?.scrollTo?.({ top: 0 });
    ref.current?.focus({ preventScroll: true });
  }, [editing]);
  return ref;
}
