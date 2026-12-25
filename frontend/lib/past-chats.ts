// The list of past chats (/coach/chats) and its hand-over to Coach. The list
// opens no chat itself: Coach does, by the rules of its own cache (app/chat.tsx).

import type { PastChat } from "./api";
import { sessionStore } from "./demo/storage";
import { parseDay, shortDate, toIso, weekStart } from "./format";

export type ChatGroup = { label: string; chats: (PastChat & { day: string })[] };

/** This week, then a group a month, in the order of the list (newest first).
 *  A month of another year has its year. */
export function groupChats(chats: PastChat[], now: Date = new Date()): ChatGroup[] {
  const today = toIso(now);
  const monday = weekStart(today);
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  const yesterday = toIso(before);
  const groups: ChatGroup[] = [];
  for (const chat of chats) {
    const written = new Date(chat.updated_at);
    const date = toIso(written);
    const thisWeek = date >= monday;
    const label = thisWeek
      ? "This week"
      : written.toLocaleDateString("en-GB", { month: "long", ...(written.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
    const day =
      date >= today ? "Today" : date === yesterday ? "Yesterday" : thisWeek ? parseDay(date).toLocaleDateString("en-GB", { weekday: "long" }) : shortDate(date);
    const last = groups.at(-1);
    if (last?.label === label) last.chats.push({ ...chat, day });
    else groups.push({ label, chats: [{ ...chat, day }] });
  }
  return groups;
}

const KEY = "treningsagent.openChat";

/** What the list hands to Coach: the chat to open, or null for a new one, and
 *  when the newest chat was written in. Coach then knows that the newest chat
 *  was left on purpose, and does not bring it back. */
export type HandedChat = { id: string | null; newest: string };

export function handChat(chat: HandedChat): void {
  try {
    sessionStore().setItem(KEY, JSON.stringify(chat));
  } catch {}
}

export function peekHandedChat(): HandedChat | null {
  try {
    const value = JSON.parse(sessionStore().getItem(KEY) ?? "null") as HandedChat | null;
    return value && typeof value.newest === "string" ? value : null;
  } catch {
    return null;
  }
}

/** Read and remove: a hand-over is used once. */
export function takeHandedChat(): HandedChat | null {
  const handed = peekHandedChat();
  try {
    sessionStore().removeItem(KEY);
  } catch {}
  return handed;
}
