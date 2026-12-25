// A card can be open here and already settled on another device (#220). Before
// a tap writes anything, the chat is asked for again. Offline, too slow, or a
// chat that is not stored: the card counts as open, as before.

import { ApiError, getConversation, type CardType, type StoredChat } from "./api";
import type { DraftRef } from "./chat-drafts";
import { EMPTY, findAgent, type Conversation } from "./chat-model";
import { loadChat } from "./chat-storage";
import { inTime } from "./in-time";
import { currentUserId } from "./supabase/client";

export type ChatCardType = Exclude<CardType, "logged_sessions" | "rule_proposals">;

/** Where the server holds a card. */
export type CardPlace = { type: ChatCardType; seq: number; index: number };

export type CardCheck =
  | { state: "open" }
  | { state: "settled"; chat: StoredChat; card: CardPlace }
  | { state: "deleted"; chatId: string };

const LISTS = {
  drafts: "drafts",
  proposals: "proposals",
  change_proposals: "changes",
  profile_updates: "profileUpdates",
  note_proposals: "notes",
} as const;

export async function checkCard(c: Conversation, ref: DraftRef, type: ChatCardType): Promise<CardCheck> {
  const item = findAgent(c, ref.itemId);
  const list: { key: string; index?: number }[] = item?.[LISTS[type]] ?? [];
  const at = list.findIndex((card) => card.key === ref.key);
  const { chatId, seq } = item ?? {};
  if (at < 0 || chatId === undefined || seq === undefined) return { state: "open" };
  const card = { type, seq, index: list[at].index ?? at };
  try {
    const chat = await inTime(() => getConversation(chatId));
    const reply = chat.items.find((i) => i.seq === seq);
    const settled = reply?.kind === "agent" && reply.cards.some((s) => s.type === type && s.index === card.index);
    return settled ? { state: "settled", chat, card } : { state: "open" };
  } catch (e) {
    return e instanceof ApiError && e.status === 404 ? { state: "deleted", chatId } : { state: "open" };
  }
}

/** For the pages outside Coach (the Log form, the plan preview), from the cache:
 *  whether the card they were handed was answered elsewhere meanwhile. A deleted
 *  chat answers nothing: what the user has on that page can still be saved. */
export async function answeredElsewhere(ref: DraftRef, type: ChatCardType): Promise<boolean> {
  const userId = await currentUserId().catch(() => null);
  const cache = userId ? (loadChat(userId) as Partial<Conversation> | null) : null;
  return !!cache && (await checkCard({ ...EMPTY, ...cache }, ref, type)).state === "settled";
}
