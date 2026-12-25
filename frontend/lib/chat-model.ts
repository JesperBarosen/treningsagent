// The Coach chat as the app holds it, and the rules for its cache (#220). The
// server's chat is the truth; what lib/chat-storage.ts keeps is a cache of it.
// Pure functions: app/chat.tsx does the fetching and the drawing.

import type {
  CardState,
  CardType,
  ChatResponse,
  Citation,
  Draft,
  NoteProposal,
  PlanChangeProposal,
  PlanProposal,
  ProfileUpdate,
  RuleProposal,
  Session,
  StoredChat,
} from "./api";
import type { DraftRef } from "./chat-drafts";
import type { Owed } from "./chat-storage";
import { hasOpenProposal } from "./coach-pending";
import type { LimitBody } from "./limits";
import type { ChangeStatus } from "@/components/plan-change-card";

/** A session the agent logged, as its card shows it now: changed or undone from
 *  the card. `card` is where the server holds it; `closed`: changed earlier, not
 *  known how, so no buttons. */
export type Logged = Session & {
  edited?: boolean;
  undone?: boolean;
  closed?: boolean;
  card?: { type: "logged_sessions" | "drafts"; index: number };
};

// `index` is the card's place in its list on the server (absent in old caches).
// "closed": answered in a chat from before chats were stored, not known how.

/** A draft the agent made (N4) and what the user did with it. Saved drafts move
 *  into `logged`, so their card gets Edit and Undo like any logged session. */
export type DraftItem = { key: string; index?: number; draft: Draft; status: "open" | "saved" | "dismissed" | "closed" };

/** A plan the coach proposed (#119) and what the user did with it. Only Accept stores it. */
export type ProposalItem = {
  key: string;
  index?: number;
  proposal: PlanProposal;
  status: "open" | "accepted" | "dismissed" | "closed";
};

/** Changes the coach proposed to the current plan (#131); `applied` holds the
 *  indexes Accept applied (all, or the ones ticked in Review). */
export type ChangeItem = {
  key: string;
  index?: number;
  proposal: PlanChangeProposal;
  status: ChangeStatus | "closed";
  applied?: number[];
};

/** A profile change the coach proposed (#137) and what the user did with it. Only Save stores it. */
export type ProfileUpdateItem = {
  key: string;
  index?: number;
  update: ProfileUpdate;
  status: "open" | "saved" | "dismissed" | "closed";
};

/** A note the coach suggested and what the user did with it. Only Save stores it. */
export type NoteItem = {
  key: string;
  index?: number;
  proposal: NoteProposal;
  status: "open" | "saved" | "dismissed" | "closed";
};

/** A source for a plan rule the coach proposed: stored as waiting; its card
 *  holds the latest decision. `closed`: the user chose Not now, and the
 *  proposal stays pending under You → Plan rules. `settled`: answered earlier. */
export type RuleItem = { key: string; index?: number; proposal: RuleProposal; closed?: boolean; settled?: boolean };

export type Item =
  | {
      id: string;
      role: "user";
      text: string;
      /** While it has no answer: its id, when it was sent, and the server's
       *  newest chat before it. A reload then waits for the answer (#220). */
      messageId?: string;
      sentAt?: number;
      after?: string | null;
    }
  | {
      id: string;
      role: "agent";
      text: string;
      logged: Logged[];
      drafts?: DraftItem[];
      proposals?: ProposalItem[];
      changes?: ChangeItem[];
      profileUpdates?: ProfileUpdateItem[];
      ruleProposals?: RuleItem[];
      notes?: NoteItem[];
      /** The claims the reply cites (#171); its [[claim id]] markers show as chips. */
      citations?: Citation[];
      /** The stored chat and the reply's place in it; absent when not stored. */
      chatId?: string;
      seq?: number;
    }
  | {
      id: string;
      role: "error";
      text: string;
      offline: boolean;
      retry: string;
      /** The failed message's id: "Send again" uses the same one. */
      messageId?: string;
      limit?: LimitBody;
      /** No answer came within the wait: said calmly, not as a fault. */
      unanswered?: boolean;
    };

export type AgentItem = Extract<Item, { role: "agent" }>;
export type UserItem = Extract<Item, { role: "user" }>;

/** The last message, when it was sent and no answer has reached this device. */
export function unansweredIn(c: Conversation): UserItem | null {
  const last = c.items.at(-1);
  return last?.role === "user" && last.messageId && last.sentAt ? last : null;
}

/** `waiting`: coach messages from earlier chats that still hold a plan or a
 *  change to decide on. "New chat" carries them over, so a proposal isn't lost
 *  with its chat; they open from the "Change waiting" chip (redesign, #182). */
export type Conversation = {
  items: Item[];
  history: unknown[];
  conversationId: string | null;
  waiting?: AgentItem[];
  /** The server has this chat. False or absent with a history: from before #220. */
  stored?: boolean;
  /** Server time of the user's newest message in it. */
  updatedAt?: string | null;
  /** False: the last answer could not be stored. */
  saved?: boolean;
  /** A tap on a card did not reach the server; the next message carries its note. */
  unsynced?: boolean;
  /** "New chat" or "Delete chat": nothing this old comes back on this device. */
  leftAt?: string | null;
};

export const EMPTY: Conversation = { items: [], history: [], conversationId: null };

/** The conversation without error bubbles (limit notices included): they
 *  describe a moment, not the chat, so they're neither saved nor restored (#144). */
export const withoutErrors = (c: Conversation): Conversation => ({
  ...c,
  items: c.items.filter((i) => i.role !== "error"),
});

/** The cache holds something the server lacks, so the cache wins. */
export const unsaved = (c: Conversation) => c.saved === false || !!c.unsynced;

/** The later of some server times (same format, so they compare as text). */
export const latestOf = (...times: (string | null | undefined)[]) =>
  times.reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);

type Lists = Pick<
  ChatResponse,
  | "reply"
  | "citations"
  | "logged_sessions"
  | "drafts"
  | "proposals"
  | "change_proposals"
  | "profile_updates"
  | "rule_proposals"
  | "note_proposals"
>;

/** One coach reply as the screen shows it, from a /chat answer or the stored
 *  chat. Ids and keys follow from the place, so they survive a reload. */
export function agentItem(id: string, lists: Lists, cards: CardState[] = [], at?: { chatId: string; seq: number }): AgentItem {
  const state = (type: CardType, index: number) => cards.find((c) => c.type === type && c.index === index);
  const place = (type: CardType, index: number) => ({ key: `${id}:${type}:${index}`, index });
  const settled = <S extends string>(type: CardType, index: number) => (state(type, index)?.status ?? "open") as S;

  /** A logged session's card after what the user did with it. */
  const now = (s: Session, type: "logged_sessions" | "drafts", index: number): Logged => {
    const c = state(type, index);
    const data = (c?.data ?? null) as Logged | null;
    return {
      ...s,
      ...data,
      edited: data?.edited || c?.status === "edited" || undefined,
      undone: data?.undone || c?.status === "removed" || undefined,
      closed: c?.status === "closed" || undefined,
      card: { type, index },
    };
  };

  const drafts: DraftItem[] = (lists.drafts ?? []).map((draft, i) => {
    const status = state("drafts", i)?.status;
    return {
      ...place("drafts", i),
      draft,
      status: status === undefined ? "open" : status === "dismissed" || status === "closed" ? status : "saved",
    };
  });
  // A saved draft is a logged session on its reply's card from then on.
  const fromDrafts = drafts.flatMap((d, i) => {
    const data = state("drafts", i)?.data as Session | null | undefined;
    return d.status === "saved" && data ? [now(data, "drafts", i)] : [];
  });

  return {
    id,
    role: "agent",
    text: lists.reply,
    ...at,
    citations: lists.citations ?? [],
    logged: [...(lists.logged_sessions ?? []).map((s, i) => now(s, "logged_sessions", i)), ...fromDrafts],
    drafts,
    proposals: (lists.proposals ?? []).map((proposal, i) => ({
      ...place("proposals", i),
      proposal,
      status: settled<ProposalItem["status"]>("proposals", i),
    })),
    changes: (lists.change_proposals ?? []).map((proposal, i) => ({
      ...place("change_proposals", i),
      proposal,
      status: settled<ChangeItem["status"]>("change_proposals", i),
      applied: (state("change_proposals", i)?.data as { applied?: number[] } | null | undefined)?.applied,
    })),
    profileUpdates: (lists.profile_updates ?? []).map((update, i) => ({
      ...place("profile_updates", i),
      update,
      status: settled<ProfileUpdateItem["status"]>("profile_updates", i),
    })),
    ruleProposals: (lists.rule_proposals ?? []).map((proposal, i) => {
      const c = state("rule_proposals", i);
      return {
        ...place("rule_proposals", i),
        proposal: (c?.data as RuleProposal | null | undefined) ?? proposal,
        settled: c?.status === "closed" || undefined,
      };
    }),
    notes: (lists.note_proposals ?? []).map((proposal, i) => ({
      ...place("note_proposals", i),
      proposal,
      status: settled<NoteItem["status"]>("note_proposals", i),
    })),
  };
}

type Card = { key: string };

/** The server's reply under the names this device already uses: a draft being
 *  saved finds its card after the merge. Only for the random ids of replies that
 *  were not stored; a stored reply's id follows from its place. */
function keepNames(theirs: AgentItem, mine: Item | undefined): AgentItem {
  if (mine?.role !== "agent" || mine.text !== theirs.text || mine.id.includes(":")) return theirs;
  const names = <T extends Card>(server: T[] | undefined, local: T[] | undefined) =>
    server?.map((card, i) => (local?.[i] ? { ...card, key: local[i].key } : card));
  return {
    ...theirs,
    id: mine.id,
    drafts: names(theirs.drafts, mine.drafts),
    proposals: names(theirs.proposals, mine.proposals),
    changes: names(theirs.changes, mine.changes),
    profileUpdates: names(theirs.profileUpdates, mine.profileUpdates),
    ruleProposals: names(theirs.ruleProposals, mine.ruleProposals),
    notes: names(theirs.notes, mine.notes),
  };
}

/** What only this device knows about a reply: the state of a card the server
 *  says is "closed", and a rule card closed with "Not now". */
function keepLocal(theirs: AgentItem, mine: Item | undefined): AgentItem {
  if (mine?.role !== "agent" || mine.text !== theirs.text) return theirs;
  const pick = <T extends { status: string }>(server: T[] = [], local: T[] = []) =>
    server.map((card, i) => (card.status === "closed" && local[i] ? local[i] : card));
  const anyClosed = theirs.logged.some((s) => s.closed) || theirs.drafts?.some((d) => d.status === "closed");
  return {
    ...theirs,
    logged: anyClosed ? mine.logged : theirs.logged,
    drafts: pick(theirs.drafts, mine.drafts),
    proposals: pick(theirs.proposals, mine.proposals),
    changes: pick(theirs.changes, mine.changes),
    profileUpdates: pick(theirs.profileUpdates, mine.profileUpdates),
    notes: pick(theirs.notes, mine.notes),
    ruleProposals: theirs.ruleProposals?.map((rule, i) => {
      const local = mine.ruleProposals?.[i];
      if (rule.settled && local) return local;
      return local?.closed && rule.proposal.status === "pending" ? { ...rule, closed: true } : rule;
    }),
  };
}

/** The server stores a card note once when the last note about that card says
 *  the same (backend add_note). Only a session's card can be tapped like that,
 *  and its id is in the note. */
export function repeatsNote(history: unknown[], note: string): boolean {
  const session = note.startsWith("[User ") ? /\(id \d+\)/.exec(note)?.[0] : undefined;
  if (!session) return false;
  const about = history.filter((m) => {
    const { content } = m as { content?: unknown };
    // A saved note has an id of its own, which can equal a session's.
    return (
      typeof content === "string" &&
      content.startsWith("[User ") &&
      !content.startsWith("[User saved the note") &&
      content.includes(session)
    );
  });
  return (about.at(-1) as { content?: unknown } | undefined)?.content === note;
}

/** The cache's history messages in plain words (card notes, and messages of
 *  turns not stored) that the server's log lacks. Counted, so two alike are two. */
function lacking(cache: Conversation, remote: StoredChat): string[] {
  const theirs = new Map<unknown, number>();
  for (const m of remote.history) {
    const { content } = m as { content?: unknown };
    theirs.set(content, (theirs.get(content) ?? 0) + 1);
  }
  return cache.history.flatMap((m, i) => {
    const { role, content } = m as { role?: string; content?: unknown };
    // A cache from before may hold a note twice that the server stored once.
    if (role !== "user" || typeof content !== "string" || repeatsNote(cache.history.slice(0, i), content)) return [];
    const left = theirs.get(content) ?? 0;
    theirs.set(content, left - 1);
    return left > 0 ? [] : [content];
  });
}

/** A card note is still on its way, or was lost when the app closed: no flag
 *  says so then, and the server's version would open the card again. */
export const noteUnsent = (cache: Conversation, remote: StoredChat) =>
  cache.conversationId === remote.conversation_id && lacking(cache, remote).some((c) => c.startsWith("[User "));

/** The cache wins over `remote`: it holds what the server lacks. A chat marked
 *  only for a note that was slow is caught up once the server holds every note. */
export const cacheWins = (cache: Conversation, remote: StoredChat | null) =>
  unsaved(cache) &&
  (cache.saved === false || !remote || cache.conversationId !== remote.conversation_id || lacking(cache, remote).length > 0);

/** Take the server's version of a chat into the cache. */
export function merge(cache: Conversation, remote: StoredChat): Conversation {
  if (noteUnsent(cache, remote)) return { ...cache, stored: true, unsynced: true };
  const chatId = remote.conversation_id;
  const mine = cache.conversationId === chatId ? withoutErrors(cache).items : [];
  const items = remote.items.map((item, i): Item => {
    const id = `${chatId}:${item.seq}`;
    if (item.kind === "user") return { id, role: "user", text: item.text };
    return keepNames(keepLocal(agentItem(id, item, item.cards, { chatId, seq: item.seq }), mine[i]), mine[i]);
  });
  return {
    items,
    history: remote.history,
    conversationId: chatId,
    stored: true,
    updatedAt: remote.updated_at,
    saved: true,
    waiting: cache.waiting,
    leftAt: cache.leftAt,
  };
}

/** The answer to the message that waits, for a cache with card notes the server
 *  lacks: only the new reply is added, and the cards keep their state here. */
export function addAnswer(cache: Conversation, remote: StoredChat): Conversation {
  const last = remote.items.at(-1);
  if (last?.kind !== "agent") return cache;
  const chatId = remote.conversation_id;
  const notes = lacking(cache, remote).map((content) => ({ role: "user", content }));
  return {
    ...cache,
    items: [...cache.items, agentItem(`${chatId}:${last.seq}`, last, last.cards, { chatId, seq: last.seq })],
    history: [...remote.history, ...notes],
    conversationId: chatId,
    stored: true,
    saved: true,
    unsynced: notes.length > 0,
    updatedAt: remote.updated_at,
  };
}

/** A cache from before #220 whose chat the server has: it counts as stored from
 *  now on, so a delete elsewhere is seen. What only this device has (a card
 *  note) stays until the next message has carried it. */
function adopt(cache: Conversation, remote: StoredChat): Conversation {
  const theirs = new Set(remote.history.map((m) => JSON.stringify(m)));
  return cache.history.every((m) => theirs.has(JSON.stringify(m)))
    ? merge(cache, remote)
    : { ...cache, stored: true, unsynced: true };
}

/** The cache holds an old chat that was opened from Past chats, and nothing newer
 *  than what was there then has come: `latest` must not take its place. */
export const openedOlder = (cache: Conversation, latest: StoredChat | null): boolean =>
  !!cache.stored &&
  !!cache.conversationId &&
  !!cache.updatedAt &&
  !!cache.leftAt &&
  cache.leftAt > cache.updatedAt &&
  latest?.conversation_id !== cache.conversationId &&
  (!latest || (latest.updated_at ?? "") <= cache.leftAt);

/** Chat `remote` was picked in Past chats. The chat it replaces is left as New
 *  chat leaves it: its open proposals wait, and it does not come back by itself.
 *  `newest`: when the server's newest chat was written in. */
export function openPicked(c: Conversation, remote: StoredChat, newest: string | null | undefined): Conversation {
  const waiting = carryOver(c).filter((w) => w.chatId !== remote.conversation_id);
  return merge(
    { ...EMPTY, waiting: waiting.length ? waiting : undefined, leftAt: latestOf(c.updatedAt, newest, c.leftAt) },
    remote,
  );
}

/** What Coach shows once the server's latest chat (or null) has arrived, or the
 *  cache's own chat, asked for by id. */
export function onOpen(cache: Conversation, remote: StoredChat | null): Conversation {
  if (cacheWins(cache, remote)) return cache;
  const newer = (than: string | null | undefined) => !!remote && (!than || (remote.updated_at ?? "") > than);
  if (cache.history.length) {
    const same = !!remote && remote.conversation_id === cache.conversationId;
    // From before #220: unless the server has it, the next message imports it.
    if (!cache.stored) return same ? adopt(cache, remote!) : cache;
    if (remote && openedOlder(cache, remote)) return cache;
    if (remote && (same || newer(cache.updatedAt))) return merge(cache, remote);
    // Deleted on another device.
    return { ...EMPTY, waiting: cache.waiting, leftAt: latestOf(cache.updatedAt, cache.leftAt) };
  }
  return remote && newer(cache.leftAt) ? merge(cache, remote) : cache;
}

/** After a send with no answer: whether `remote` holds the message, answered.
 *  `before` is the cache with the message on screen; `seen` is the newest chat
 *  the server had before it (for a chat with no id yet). */
export function turnStored(before: Conversation, remote: StoredChat | null, message: string, seen: string | null): boolean {
  if (!remote || remote.items.at(-1)?.kind !== "agent") return false;
  const theirs = remote.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));
  if (theirs.at(-1) !== message) return false;
  if (before.conversationId) return theirs.length >= before.items.filter((i) => i.role === "user").length;
  return theirs.length === 1 && (!seen || (remote.updated_at ?? "") > seen);
}

/** Only the proposals and changes still open, without the message around them. */
function keepOpen(i: AgentItem): AgentItem {
  return {
    id: i.id,
    role: "agent",
    text: "",
    logged: [],
    chatId: i.chatId,
    seq: i.seq,
    proposals: i.proposals?.filter((p) => p.status === "open"),
    changes: i.changes?.filter((p) => p.status === "open"),
  };
}

/** What "New chat" carries over: every coach message with a proposal still open. */
export function carryOver(c: Conversation): AgentItem[] {
  const agents = [...(c.waiting ?? []), ...c.items].filter((i): i is AgentItem => i.role === "agent");
  return agents.filter(hasOpenProposal).map(keepOpen);
}

/** Apply `change` to the coach message `itemId`, in the chat or in the waiting list. */
export function mapAgent(c: Conversation, itemId: string, change: (i: AgentItem) => AgentItem): Conversation {
  const map = <T extends Item>(list: T[]) => list.map((i) => (i.id === itemId && i.role === "agent" ? change(i) : i)) as T[];
  return { ...c, items: map(c.items), waiting: c.waiting && map(c.waiting) };
}

/** The coach message `itemId`, in the chat or in the waiting list. */
export const findAgent = (c: Conversation, itemId: string) =>
  [...c.items, ...(c.waiting ?? [])].find((i): i is AgentItem => i.id === itemId && i.role === "agent");

/** The list of a coach message that holds each kind of card. */
export const CARD_LISTS = {
  drafts: "drafts",
  proposals: "proposals",
  change_proposals: "changes",
  profile_updates: "profileUpdates",
  note_proposals: "notes",
  rule_proposals: "ruleProposals",
} as const;
export type ListedCard = keyof typeof CARD_LISTS;

type AnyCard = { key: string; index?: number; status?: string };

/** What a card's buttons act on. */
export function cardRef(item: AgentItem, type: ListedCard, key: string): DraftRef {
  const list: AnyCard[] = item[CARD_LISTS[type]] ?? [];
  const at = list.findIndex((c) => c.key === key);
  const { chatId, seq } = item;
  const place = at >= 0 && chatId !== undefined && seq !== undefined ? { chatId, seq, index: list[at].index ?? at } : undefined;
  return { itemId: item.id, key, ...(place && { place }) };
}

/** The card `ref` names, on the screen: by its key, or by its place when the chat
 *  was opened again meanwhile. Null when its chat is not here. */
export function findCard(c: Conversation, ref: DraftRef, type: ListedCard): { itemId: string; key: string; index: number; status?: string } | null {
  const { place } = ref;
  const item =
    findAgent(c, ref.itemId) ??
    [...c.items, ...(c.waiting ?? [])].find(
      (i): i is AgentItem => i.role === "agent" && !!place && i.chatId === place.chatId && i.seq === place.seq,
    );
  const list: AnyCard[] = item?.[CARD_LISTS[type]] ?? [];
  let at = list.findIndex((x) => x.key === ref.key);
  if (at < 0 && place && item?.chatId === place.chatId) at = list.findIndex((x, i) => (x.index ?? i) === place.index);
  return item && at >= 0 ? { itemId: item.id, key: list[at].key, index: list[at].index ?? at, status: list[at].status } : null;
}

/** The server's chat with what it has not heard yet: a card that was answered
 *  here is answered, whatever the server says. */
export function withOwed(remote: StoredChat, owed: Owed[]): StoredChat {
  return owed
    .filter((o) => o.chatId === remote.conversation_id && o.event.card)
    .reduce((chat, { event }) => {
      const { type, seq, index } = event.card!;
      const items = chat.items.map((i) => {
        if (i.kind !== "agent" || i.seq !== seq) return i;
        const was = i.cards.find((s) => s.type === type && s.index === index);
        const state = { type, index, status: event.status!, data: event.data ?? was?.data ?? null } as CardState;
        return { ...i, cards: [...i.cards.filter((s) => s !== was), state] };
      });
      const heard = chat.history.some((m) => (m as { content?: unknown }).content === event.note);
      return { ...chat, items, history: heard ? chat.history : [...chat.history, { role: "user", content: event.note }] };
    }, remote);
}

/** The card at `card` as another device left it (lib/card-check.ts): the whole
 *  chat when the cache holds nothing the server lacks, else that card alone. */
export function settledElsewhere(
  c: Conversation,
  itemId: string,
  remote: StoredChat,
  card: {
    type: Exclude<ListedCard, "rule_proposals">;
    seq: number;
    index: number;
  },
): Conversation {
  const theirs = remote.items.find((i) => i.seq === card.seq);
  if (theirs?.kind !== "agent") return c;
  const server = agentItem(itemId, theirs, theirs.cards, { chatId: remote.conversation_id, seq: card.seq });
  if (!server[CARD_LISTS[card.type]]?.[card.index]) return c;
  const base = !unsaved(c) && c.conversationId === remote.conversation_id ? merge(c, remote) : c;
  return withCardOf(base, itemId, server, card);
}

type PlacedCard = { type: Exclude<ListedCard, "rule_proposals">; index: number };

/** The last answer to the card at `place` that the server has not heard yet. */
export function answerOwed(owed: Owed[], place: DraftRef["place"], type: PlacedCard["type"]): CardState | null {
  const at = owed.findLast(
    ({ chatId, event: { card } }) =>
      !!place && chatId === place.chatId && card?.type === type && card.seq === place.seq && card.index === place.index,
  );
  return at ? { type, index: at.event.card!.index, status: at.event.status!, data: at.event.data ?? null } : null;
}

/** The card of `state` as another tab on this device left it: that card alone. */
export function settledHere(c: Conversation, itemId: string, state: CardState): Conversation {
  const card = { type: state.type as PlacedCard["type"], index: state.index };
  const mine = findAgent(c, itemId);
  const what = (mine?.[CARD_LISTS[card.type]] ?? []) as { draft?: unknown; proposal?: unknown; update?: unknown }[];
  const lists = { reply: "", [card.type]: what.map((x) => x.draft ?? x.proposal ?? x.update) } as unknown as Lists;
  return withCardOf(c, itemId, agentItem(itemId, lists, [state]), card);
}

/** Reply `itemId` with the state that `server` gives one card, and the session it saved. */
function withCardOf(c: Conversation, itemId: string, server: AgentItem, card: PlacedCard): Conversation {
  const list = CARD_LISTS[card.type];
  const state = server[list]?.[card.index] as { status: string; applied?: number[] } | undefined;
  if (!state) return c;
  return mapAgent(c, itemId, (mine) => {
    const saved =
      card.type === "drafts"
        ? server.logged.filter(
            (s) => s.card?.type === "drafts" && s.card.index === card.index && !mine.logged.some((m) => m.id === s.id),
          )
        : [];
    // "closed" is kept from this device by a merge, but it was answered: no buttons.
    const cards = (mine[list] as { index?: number; status: string }[] | undefined)?.map((x, i) =>
      (x.index ?? i) === card.index ? { ...x, status: state.status, applied: state.applied } : x,
    );
    return { ...mine, logged: [...mine.logged, ...saved], [list]: cards };
  });
}

/** A UUID for a message; also where `randomUUID` is missing (http on a phone in dev). */
export function newMessageId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
