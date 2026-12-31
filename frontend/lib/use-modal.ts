import { useEffect, useRef, type RefObject } from "react";

/** Shows a native dialog while `open`, and returns its `onClose`.
 *  Next keeps the page that was left in the document, hidden. A modal dialog that is still open there keeps
 *  every other page dead: no link, no menu. So it closes when its page is left, and opens again with the page. */
export function useModal(ref: RefObject<HTMLDialogElement | null>, open: boolean, onClose?: () => void) {
  const leaving = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    leaving.current = false;
    if (!dialog.open) dialog.showModal?.();
    return () => {
      leaving.current = true; // the close event comes later, and it is not the user's
      if (dialog.open) dialog.close?.();
    };
  }, [ref, open]);
  return () => {
    if (!leaving.current) onClose?.();
  };
}
