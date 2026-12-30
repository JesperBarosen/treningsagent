// The text about data before the first message (components/data-step.tsx) shows once for each user
// on a device. The mark is not one of the saved reads or chats, so a sign-out keeps it.

import { localStore } from "./demo/storage";

const key = (userId: string) => `treningsagent.dataSeen.${userId}`;

/** This user has tapped the button here. Where the storage can't be read, it shows again. */
export function dataSeen(userId: string | null): boolean {
  try {
    return userId !== null && localStore().getItem(key(userId)) !== null;
  } catch {
    return false;
  }
}

export function noteDataSeen(userId: string): void {
  try {
    localStore().setItem(key(userId), "1");
  } catch {}
}
