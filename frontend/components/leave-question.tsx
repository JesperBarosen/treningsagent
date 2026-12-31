import { ConfirmDelete } from "./confirm-delete";

/** Asked before a form closes with something in it that is not saved (lib/form-back.ts). It
 *  stands over the menu wherever the page is scrolled, so the user's place in the form is
 *  kept. The last child of the form. */
export function LeaveQuestion({ onLeave, onKeep }: { onLeave: () => void; onKeep: () => void }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-5 bg-canvas px-5 py-3 sm:-mx-6 sm:px-6">
      <ConfirmDelete
        title="Not saved"
        question="Leave the form? What you changed is not saved."
        confirmLabel="Leave"
        keepLabel="Go on"
        busy={false}
        onDelete={onLeave}
        onKeep={onKeep}
      />
    </div>
  );
}
