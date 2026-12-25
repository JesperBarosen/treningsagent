// The Coach chat is saved in localStorage so it survives a reload. It is
// stored per user and cleared on sign-out, so someone else signing in on the
// same browser never sees it.

import type { CardEvent } from "./api";
import { localStore } from "./demo/storage";

const PREFIX = "treningsagent.chat.";
const VERSION = "v2";

/** Keys from before chats were stored per user. Their owner is unknown, so they are dropped. */
const LEGACY_KEYS = [`${PREFIX}v1`, `${PREFIX}v2`];

export const chatKey = (userId: string) => `${PREFIX}${VERSION}.${userId}`;

export function loadChat(userId: string): unknown {
  try {
    const raw = localStore().getItem(chatKey(userId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // blocked storage or a corrupt entry: start fresh
  }
}

export function saveChat(userId: string, chat: unknown): void {
  try {
    localStore().setItem(chatKey(userId), JSON.stringify(chat));
  } catch {
    // private mode or full storage: the chat still works, it just won't survive a reload
  }
}

/** What the user did with a card, until the chat it is in has it on the server.
 *  Kept beside the cached chat: the user can leave a chat, or close the app,
 *  before the server has heard, and its card must not open again. */
export type Owed = { chatId: string; event: CardEvent };

const owedKey = (userId: string) => `${PREFIX}owed.${userId}`;

export function loadOwed(userId: string | null): Owed[] {
  if (!userId) return [];
  try {
    const list = JSON.parse(localStore().getItem(owedKey(userId)) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveOwed(userId: string, list: Owed[]): void {
  try {
    if (list.length) localStore().setItem(owedKey(userId), JSON.stringify(list));
    else localStore().removeItem(owedKey(userId));
  } catch {}
}

export function owe(userId: string | null, owed: Owed): void {
  if (userId) saveOwed(userId, [...loadOwed(userId), owed]);
}

/** Forget what `done` says is over: stored, or its chat is gone. */
export function settleOwed(userId: string | null, done: (o: Owed) => boolean): void {
  const list = loadOwed(userId);
  const left = list.filter((o) => !done(o));
  if (userId && left.length < list.length) saveOwed(userId, left);
}

/** Drops chats saved before they were keyed by user. */
export function dropLegacyChats(): void {
  try {
    LEGACY_KEYS.forEach((k) => localStore().removeItem(k));
  } catch {}
}

/** Removes every saved chat on this browser, for any user. Called on sign-out. */
export function clearSavedChats(): void {
  try {
    const keys = Array.from({ length: localStore().length }, (_, i) => localStore().key(i));
    keys.forEach((k) => {
      if (k?.startsWith(PREFIX)) localStore().removeItem(k);
    });
  } catch {}
}
