"use client";

import { useSyncExternalStore } from "react";
import { Switch } from "@/components/switch";
import { readAutoSave, saveAutoSave, subscribeChatDrafts } from "@/lib/chat-drafts";

/** "Save chat sessions without asking" (N4). Off by default: the coach drafts a
 *  session and you save it. On: the coach saves it straight away, as before. */
export function AutoSaveSetting() {
  const on = useSyncExternalStore(subscribeChatDrafts, readAutoSave, () => false);
  return (
    <Switch
      label="Save chat sessions without asking"
      hint="Off: the coach shows what it understood, and you tap Save or Review. On: it saves straight away, and you can still edit or undo. This device only."
      checked={on}
      onChange={saveAutoSave}
    />
  );
}
