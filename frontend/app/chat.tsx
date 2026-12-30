"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Logo } from "@/components/logo";
import { isDemo } from "@/lib/demo/mode";
import { DemoAnswerNote, DemoSteps, useDemoReplies } from "@/components/demo/demo-chat";
import { HistoryIcon, InfoIcon, PencilIcon, SendIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { PainLine } from "@/components/pain-line";
import { LoggedSessionCard } from "@/components/session-card";
import type { LinkChange } from "@/components/plan-link-notice";
import { ConfirmDelete } from "@/components/confirm-delete";
import { RowMenu } from "@/components/row-menu";
import { PullNewChat } from "@/components/pull-new-chat";
import { Button, ButtonLink, EmptyState, ErrorState, HIT_AREA_Y, OfflineHint, Skeleton } from "@/components/states";
import { asSession, DraftCard } from "@/components/draft-card";
import Link from "@/components/app-link";
import { NoteProposalCard } from "@/components/note-proposal-card";
import { PlanChangeCard } from "@/components/plan-change-card";
import { PlanProposalCard } from "@/components/plan-proposal-card";
import { AnswerSources } from "@/components/answer-sources";
import { AppLimitNote } from "@/components/app-limit";
import { CitationChip, PaperSheet } from "@/components/paper-sheet";
import { chipFor } from "@/lib/citations";
import { ProfileUpdateCard } from "@/components/profile-update-card";
import { RuleProposalCard } from "@/components/rule-proposal-card";
import { changeLines } from "@/lib/profile";
import {
  ApiError,
  applyPlanChange,
  createNote,
  createPlan,
  createSession,
  deleteConversation,
  draftInput,
  getConversation,
  getLatestConversation,
  getPlans,
  getSessions,
  LimitError,
  noteFoundTurn,
  postCardEvent,
  sendChat,
  type CardEvent,
  type CardType,
  type Citation,
  type Draft,
  type Plan,
  type NoteProposal,
  type PlanChangeProposal,
  type PlanLink,
  type PlanProposal,
  type ProfileUpdate,
  type RuleDecision,
  type RuleProposal,
  saveProfile,
  type Session,
  type StoredChat,
} from "@/lib/api";
import {
  addAnswer,
  agentItem,
  answerOwed,
  cacheWins,
  cardRef,
  carryOver,
  EMPTY,
  findAgent,
  findCard,
  latestOf,
  mapAgent,
  merge,
  newMessageId,
  noteUnsent,
  onOpen,
  openedOlder,
  openPicked,
  repeatsNote,
  settledElsewhere,
  settledHere,
  turnStored,
  unansweredIn,
  unsaved,
  withoutErrors,
  withOwed,
  type AgentItem,
  type Conversation,
  type Item,
  type ListedCard,
  type Logged,
  type UserItem,
} from "@/lib/chat-model";
import { checkCard, type ChatCardType } from "@/lib/card-check";
import { inTime, LATEST_WAIT_MS } from "@/lib/in-time";
import { limitMessage, SUPPORT_LABEL, type LimitBody } from "@/lib/limits";
import { handProposalToPreview, takeSettledProposal } from "@/lib/plan-preview";
import {
  clearDraftForForm,
  handDraftToForm,
  parseHandedDraft,
  peekDraftForForm,
  readAutoSave,
  takeSavedDraft,
  type DraftRef,
} from "@/lib/chat-drafts";
import { dropLegacyChats, loadChat, loadOwed, owe, saveChat, settleOwed, type Owed } from "@/lib/chat-storage";
import { useComposerKeyboard } from "@/lib/keyboard";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { currentUserId } from "@/lib/supabase/client";
import { DataStep } from "@/components/data-step";
import { dataSeen, noteDataSeen } from "@/lib/data-step";
import { sessionSummary, todayIso } from "@/lib/format";
import { hasOpenProposal, pendingIn, pendingLabel } from "@/lib/coach-pending";
import { takeHandedChat } from "@/lib/past-chats";
import { coachQuestion, todayPlan } from "@/lib/today";
import { appLimit } from "@/lib/app-limit";
import { Markdown } from "@/lib/markdown";
import { ruleName } from "@/lib/rule-words";
import { SessionSheet } from "./sessions/session-sheet";

export { carryOver, withoutErrors };

/** Starters fill the input (the user adds their numbers); questions send at once. */
const QUICK_REPLIES = [
  { label: "Log a run", fill: "Ran  km in  min today, effort " , caret: 4 },
  { label: "Log climbing", fill: "Climbed for  min today, effort . Climbs: ", caret: 12 },
  { label: "Am I improving?", send: "Am I improving?" },
  { label: "This week's load", send: "How is my training load this week?" },
] as const;

/** The two ways into a new chat. "Log a session" fills in what the day's plan is about. */
const LOG_RUN = { label: "Log a session", note: "“Ran 8 km, easy”", fill: QUICK_REPLIES[0].fill, caret: QUICK_REPLIES[0].caret };
const LOG_CLIMB = { label: "Log a session", note: "“Climbed 90 min, 3 reds”", fill: QUICK_REPLIES[1].fill, caret: QUICK_REPLIES[1].caret };
const IMPROVING = { label: "Am I improving?", note: "Last 14 days", send: "Am I improving?" };

/** The question before something is lost, over the messages. With large text it
 *  scrolls in itself, so the message field stays on the screen. */
const QUESTION = "max-h-[45cqh] min-h-0 shrink overflow-y-auto px-5 pb-2 sm:px-6";

/** Where a finger or a keyboard is at work on words. */
const TEXT_FIELD = "input:not([type=checkbox]), textarea, select, [contenteditable]";

/** "Run · 10 km · 30 min · effort 6 on 2026-11-14 (id 7)", for the coach's history notes. */
const describe = (s: Session) => `${sessionSummary(s)} on ${s.date} (id ${s.id})`;

/** History notes for changes made on a Logged card. The system prompt explains them. */
export const removedNote = (s: Session) =>
  `[User removed the session: ${describe(s)}. It is no longer in their log.]`;
export const editedNote = (s: Session) => `[User edited the session to: ${describe(s)}.]`;
export const savedDraftNote = (s: Session) => `[User saved the draft as: ${describe(s)}.]`;
export const dismissedDraftNote = (d: Draft) =>
  `[User dismissed the draft: ${sessionSummary(asSession(d))} on ${d.date}. Nothing was stored.]`;
export const acceptedPlanNote = (p: Plan) =>
  `[User accepted the plan: ${p.name}, ${p.weeks} weeks from ${p.start_date} (plan id ${p.id}). It is saved.]`;
const profileChange = (u: ProfileUpdate) =>
  changeLines(u.changes, u.before).map((l) => `${l.label}: ${l.to}`).join("; ");
export const savedProfileNote = (u: ProfileUpdate) => `[User saved the profile change: ${profileChange(u)}.]`;
/** The coach's history note for a decision on a rule source. */
export const ruleNote = (p: RuleProposal, decision: RuleDecision) =>
  decision === "approve"
    ? `[User approved ${p.cite} (pmid:${p.pmid}) as the source for ${p.code}: ${p.text}. Plans use it from now on.]`
    : decision === "reject"
      ? `[User chose not to use ${p.cite} (pmid:${p.pmid}) for ${p.code}. The rule is unchanged.]`
      : `[User stopped using ${p.cite} (pmid:${p.pmid}) for ${p.code}. The rule is back to its default.]`;
/** Without the note's words: a deleted note must not live on in the chat's history. */
export const savedMemoryNote = (id: number) => `[User saved the note (id ${id}).]`;
export const dismissedMemoryNote = "[User dismissed the note. Nothing was stored.]";
export const dismissedProfileNote = (u: ProfileUpdate) =>
  `[User dismissed the profile change: ${profileChange(u)}. Nothing was stored.]`;
/** The link between a logged session and a planned one changed on its card (#117). */
export const linkNote = (s: Session, change: LinkChange) =>
  change.kind === "linked"
    ? `[User counted the session ${describe(s)} as the planned ${change.planned.title} on ${change.planned.date}.]`
    : change.kind === "unlinked"
      ? `[User undid the link: the session ${describe(s)} no longer counts as the planned ${change.planned.title} on ${change.planned.date}.]`
      : `[User said the session ${describe(s)} wasn't one of their planned sessions.]`;
export const dismissedPlanNote = (p: PlanProposal) =>
  `[User dismissed the plan proposal: ${p.plan.name}. Nothing was stored.]`;
/** A change proposal accepted in full or in part (#131): what changed, and what the user left out. */
export const acceptedChangeNote = (p: PlanChangeProposal, applied: number[]) => {
  const lines = (keep: boolean) =>
    p.changes.filter((c) => applied.includes(c.index) === keep).map((c) => c.description);
  const left = lines(false);
  return (
    `[User accepted the plan change: ${lines(true).join("; ")} (plan id ${p.plan.id}). It is saved.` +
    (left.length ? ` They left out: ${left.join("; ")}.]` : "]")
  );
};
export const dismissedChangeNote = (p: PlanChangeProposal) =>
  `[User dismissed the plan change: ${p.changes.map((c) => c.description).join("; ")}. Nothing was changed.]`;

/** Append a note for the coach to the stored history (the API merges it with the
 *  next user message into one turn). Not before the first reply: nothing to note. */
const withNote = (history: unknown[], note: string) =>
  history.length && !repeatsNote(history, note) ? [...history, { role: "user", content: note }] : history;

function loadConversation(userId: string): Conversation {
  const saved = loadChat(userId);
  if (!saved || typeof saved !== "object") return EMPTY;
  // Chats saved before #144 may still hold a notice: drop it on the way in.
  const convo = withoutErrors({ ...EMPTY, ...(saved as Conversation) });
  // Waiting proposals decided last time are done with.
  const waiting = convo.waiting?.filter(hasOpenProposal);
  return waiting?.length ? { ...convo, waiting } : { ...convo, waiting: undefined };
}

const newId = () => Math.random().toString(36).slice(2);

/** The waiting proposals that don't belong to chat `id`, which is gone. */
function othersWaiting(c: Conversation, id: string): AgentItem[] | undefined {
  const rest = c.waiting?.filter((w) => w.chatId !== id);
  return rest?.length ? rest : undefined;
}

/** The chat `id` was deleted: the screen lets go of it and of what was waiting
 *  in it. `times`: nothing that old comes back on this device. */
function dropped(c: Conversation, id: string, ...times: (string | null | undefined)[]): Conversation {
  const waiting = othersWaiting(c, id);
  if (c.conversationId !== id) return { ...c, waiting };
  return { ...EMPTY, waiting, leftAt: latestOf(c.updatedAt, c.leftAt, ...times) };
}

/** Nothing is cached here, so the server may hold a chat to continue. */
const blank = (c: Conversation) => !c.items.length && !c.history.length && !c.leftAt;

export { LATEST_WAIT_MS };

/** After a reload in the middle of an answer: how often the server is asked for
 *  it, and for how long from the send. Send, New chat and Delete chat are off
 *  meanwhile. The server may work on one answer for 300 s (backend/vercel.json),
 *  so "Send again" comes only after that: before it, the first answer could still
 *  arrive and the same turn would run twice. */
export const ANSWER_POLL_MS = 5000;
export const ANSWER_WAIT_MS = 305_000;
/** A send that lost the connection sooner than this never reached the server. */
export const NOT_SENT_MS = 3000;

/** Answers to cards on their way to the server, by the card's place. Outside
 *  Coach: its chat can be left and opened again before the save returns, and a
 *  second tap waits for the first. */
const answers = new Map<string, Promise<void>>();

/** What leaving a chat means for what is in it, asked before it happens. */
type Risk = "messages" | "lost" | "later" | "unanswered" | "answered";
const AT_RISK: Record<Risk, string> = {
  messages: "The messages here that are not saved will be lost.",
  lost: "What you did with a card here has not reached the coach, and it will not if you leave.",
  later: "What you did with a card here is not sent yet. It is kept on this device and sent later.",
  unanswered: "The last message here has no answer, and it will be lost.",
  answered: "The answer to your message here is in.",
};

const latestInTime = () => inTime((signal) => getLatestConversation(signal));

export function Chat() {
  const [convo, setConvo] = useState<Conversation>(EMPTY);
  // The same value, readable at once by what runs after a fetch or a tap.
  const convoRef = useRef<Conversation>(EMPTY);
  // The cache as this Coach read it.
  const read = useRef<Conversation | null>(null);
  // Counts the changes made here, so a late server answer never overwrites one.
  const version = useRef(0);
  // Card taps on their way to the server, in order.
  const posts = useRef<Promise<unknown>>(Promise.resolve());
  // The server's newest chat when Coach opened: null for none, undefined when unknown.
  const seen = useRef<string | null | undefined>(undefined);
  // Who is signed in, for what finishes after Coach has closed.
  const userRef = useRef<string | null>(null);
  // The chat was deleted elsewhere while the user was writing in it.
  const [wasDeleted, setWasDeleted] = useState(false);
  // The question in place before something is lost.
  const [confirming, setConfirming] = useState<"delete" | "new" | "open" | null>(null);
  // The chat picked in Past chats, while it is on its way or could not be opened.
  // The chat on this device stays in the cache, off the screen, until it is here.
  const [opening, setOpening] = useState<{ id: string; failed?: "gone" | "offline" | "error"; message?: string } | null>(null);
  // Only the last pick counts.
  const picks = useRef(0);
  // Where to after the question: the id of a picked chat, or null for a new one.
  const picked = useRef<string | null>(null);
  const [risk, setRisk] = useState<Risk>("messages");
  // What was done with the cards here is being sent before the chat is left.
  const [leaving, setLeaving] = useState(false);
  const leavingNow = useRef(false);
  // Picked in Past chats while the coach still answers here: asked about after that.
  const heldPick = useRef<string | null | undefined>(undefined);
  const [held, setHeld] = useState(false);
  // Cards answered while their chat was not here: a chat fetched meanwhile is too old.
  const away = useRef(0);
  const pastRef = useRef<HTMLDivElement>(null);
  // No cache: the latest chat is on its way, and a message would start another.
  const [loading, setLoading] = useState(false);
  // Messages sent since Coach opened: a late server chat must not replace theirs.
  const sends = useRef(0);
  // A message from before a reload that is still waiting for its answer.
  const [pending, setPending] = useState<UserItem | null>(null);
  // Chats found deleted elsewhere: an answer that arrives late must not bring one back.
  const gone = useRef(new Set<string>());
  // False once Coach is closed; what arrives after that goes to the cache.
  const shown = useRef(true);
  const newRef = useRef<HTMLDivElement>(null);
  const [deleting, setDeleting] = useState(false);
  // Only the last delete says when Coach is free again.
  const deletes = useRef(0);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [restored, setRestored] = useState(false);
  // Whose chat this is: it is saved under their id, so another account never restores it.
  const [userId, setUserId] = useState<string | null>(null);
  // The text about data comes before the first message: nothing is sent until it is "seen".
  const [dataStep, setDataStep] = useState<"unknown" | "needed" | "seen">("unknown");
  const agreed = useRef(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  // The coach is at work on a message: nothing else is sent meanwhile.
  const busy = sending || pending !== null;
  // The logged session whose sheet is open in edit mode, from its card's Edit.
  const [editing, setEditing] = useState<Session | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The messages area: the only thing on Coach that scrolls (#144).
  const scrollRef = useRef<HTMLDivElement>(null);
  const keyboard = useComposerKeyboard();
  // Null outside the demo; in it, the recorded questions not asked yet.
  const demoReplies = useDemoReplies(convo.items);
  // A new chat's one question, from today's plan and what is logged today. An
  // extra: on any error it stays the open question.
  const [question, setQuestion] = useState(() => coachQuestion({ kind: "no-plan" }, false));
  const [climbToday, setClimbToday] = useState(false);
  const [showWaiting, setShowWaiting] = useState(false);

  useEffect(() => {
    if (isDemo()) return; // a question about today has no recorded answer
    const controller = new AbortController();
    const today = todayIso();
    Promise.allSettled([getPlans(controller.signal), getSessions(1, controller.signal)]).then(([plans, sessions]) => {
      if (controller.signal.aborted) return;
      const plan = plans.status === "fulfilled" ? (plans.value?.current ?? null) : null;
      const logged =
        sessions.status === "fulfilled" && Array.isArray(sessions.value) && sessions.value.some((s) => s.date === today);
      const now = todayPlan(plan, today);
      setQuestion(coachQuestion(now, logged));
      setClimbToday(now.kind === "session" && now.session.sport === "climbing");
    });
    return () => controller.abort();
  }, []);

  /** Every change to the chat goes through here. `fromServer` changes don't
   *  count as the user's. */
  function change(next: (c: Conversation) => Conversation, fromServer = false) {
    const value = next(convoRef.current);
    if (value === convoRef.current) return;
    if (!fromServer) version.current++;
    convoRef.current = value;
    setConvo(value);
  }

  /** A change that must survive a closed Coach. Sign-out removes the cache, so
   *  nothing comes back. `applies`: whether the cache still wants it. */
  function keep(next: (c: Conversation) => Conversation, applies: (c: Conversation) => boolean = () => true) {
    change(next);
    if (shown.current || !userRef.current) return;
    const cache = loadChat(userRef.current) as Conversation | null;
    if (cache && applies(cache)) saveChat(userRef.current, withoutErrors(next(cache)));
  }

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  useEffect(() => {
    // Limit notices and other error bubbles are temporary (#144): never saved,
    // so a reload doesn't bring back a notice that may no longer apply.
    // Nor the copy just read: Coach left behind may have put an answer in the
    // cache since, and it would be lost.
    if (restored && userId && convo !== read.current) saveChat(userId, withoutErrors(convo));
  }, [convo, restored, userId]);

  // The last message sits right above the composer: keep the messages area
  // scrolled to its end on a new message and when the keyboard opens or the
  // visible height changes (#144). The document itself never scrolls.
  const toEnd = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => {
    toEnd();
    // A long answer under the app's limit: a new or restored chat opens at the limit.
    // Not when the keyboard opens (below), or it would jump away from what is read.
    const el = scrollRef.current;
    const limit = el?.querySelector("li:last-child [data-testid=app-limit]");
    if (el && limit && limit.getBoundingClientRect().top < el.getBoundingClientRect().top) limit.scrollIntoView({ block: "start" });
  }, [toEnd, convo.items.length, convo.saved, convo.conversationId, busy, loading, dataStep]);
  // The button about data is gone: the focus goes to the chat it uncovered.
  useEffect(() => {
    if (dataStep !== "seen" || !agreed.current) return;
    agreed.current = false;
    scrollRef.current?.focus({ preventScroll: true });
  }, [dataStep]);
  // Only when the keyboard takes room. When it closes, the reader stays where they
  // are: a press on a card closes it, and a jump would move the button away.
  const roomWas = useRef<number | null>(null);
  useEffect(() => {
    const room = keyboard.height;
    if (room !== null && (roomWas.current === null || room < roomWas.current)) toEnd();
    roomWas.current = room;
  }, [toEnd, keyboard.height]);

  // Back on this tab: another device may have written meanwhile. Not while a
  // message or an error bubble is last, which the server's chat does not hold.
  useEffect(() => {
    const onVisible = () => {
      const { conversationId, stored, items } = convoRef.current;
      const last = items.at(-1);
      if (document.visibilityState !== "visible" || !stored || !conversationId) return;
      if (last?.role === "agent" && last.seq !== undefined) refetch(conversationId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // What it calls works on refs and state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Chat `id` was found deleted by something else than a send. */
  function chatGone(id: string) {
    gone.current.add(id);
    settleOwed(userRef.current, (o) => o.chatId === id);
    if (convoRef.current.conversationId === id) setWasDeleted(true);
    keep((c) => dropped(c, id));
  }

  /** The server has these messages of chat `id`: its card notes are no longer owed. */
  function heard(id: string, history: unknown[]) {
    const notes = new Set(history.map((m) => (m as { content?: unknown }).content));
    settleOwed(userRef.current, (o) => o.chatId === id && notes.has(o.event.note));
  }

  /** Whether the answer to `asked` is here now; then the screen shows it. */
  async function findAnswer(asked: UserItem, cancelled: () => boolean): Promise<boolean> {
    // A Coach that was closed during the send may have put the answer in the cache.
    const cache = userRef.current ? (loadChat(userRef.current) as Conversation | null) : null;
    const at = cache?.items.findIndex((i) => i.id === asked.id) ?? -1;
    if (cache && at >= 0 && cache.items[at + 1]?.role === "agent") {
      change(() => ({ ...cache }), true);
      return true;
    }
    await posts.current;
    const since = version.current;
    const before = convoRef.current;
    const id = before.conversationId;
    try {
      const remote = id ? await inTime(() => getConversation(id)) : await latestInTime();
      if (cancelled() || version.current !== since) return false;
      if (!turnStored(before, remote, asked.text, asked.after ?? null)) return false;
      heard(remote!.conversation_id, remote!.history);
      noteFoundTurn(remote!);
      change((c) => (unsaved(c) || noteUnsent(c, remote!) ? addAnswer(c, remote!) : merge(c, remote!)), true);
      return true;
    } catch (e) {
      if (cancelled() || !(e instanceof ApiError && e.status === 404 && id && before.stored)) return false;
      chatGone(id);
      setDraft((typed) => (typed ? `${asked.text}\n${typed}` : asked.text));
      return true;
    }
  }

  // The answer to a message from before a reload: asked for at a calm pace,
  // up to a limit, after which "Send again" uses the same message id.
  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      const found = await findAnswer(pending, () => cancelled);
      if (cancelled) return;
      if (!found && Date.now() < pending.sentAt! + ANSWER_WAIT_MS) {
        timer = setTimeout(ask, ANSWER_POLL_MS);
        return;
      }
      if (!found) {
        const bubble: Item = {
          id: newId(),
          role: "error",
          text: "No answer to this message.",
          offline: false,
          retry: pending.text,
          messageId: pending.messageId,
          unanswered: true,
        };
        change((c) => ({ ...c, items: [...c.items, bubble] }));
      }
      setPending(null);
      // The wait is over: now the chat that was picked meanwhile.
      const pick = heldPick.current;
      heldPick.current = undefined;
      setHeld(false);
      if (pick === undefined) return;
      const { items, saved } = convoRef.current;
      if (!items.length) go(pick);
      else askFirst(pick, saved === false ? "messages" : found ? "answered" : "unanswered");
    };
    ask();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Once per waiting message: what it calls works on refs and state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  /** Fetch chat `id` again and take it, unless something changed here meanwhile
   *  or the cache holds what the server lacks. */
  async function refetch(id: string) {
    await posts.current;
    const at = version.current;
    try {
      const remote = await inTime(() => getConversation(id));
      if (version.current === at && !cacheWins(convoRef.current, remote)) change((c) => merge(c, remote), true);
    } catch {
      // the cache stands; the next open tries again
    }
  }

  /** A send got no answer: the server may have stored the turn all the same. */
  async function lookForTurn(before: Conversation, message: string) {
    await posts.current;
    const at = version.current;
    try {
      const id = before.conversationId;
      // With no id and no idea what was there before, an old chat could look like this one.
      if (!id && seen.current === undefined && !before.leftAt) return;
      const remote = id ? await inTime(() => getConversation(id)) : await latestInTime();
      const since = latestOf(before.leftAt, seen.current);
      if (version.current === at && !unsaved(convoRef.current) && turnStored(before, remote, message, since)) {
        heard(remote!.conversation_id, remote!.history);
        noteFoundTurn(remote!);
        change((c) => merge(c, remote!), true);
      }
    } catch {
      // still unreachable: "Send again" uses the same message id
    }
  }

  async function send(text: string, messageId = newMessageId()) {
    const message = text.trim();
    if (!message || !restored || dataStep !== "seen" || loading || busy || deleting || leaving) return;
    sends.current++;
    setDraft("");
    setSending(true);
    setWasDeleted(false);
    setConfirming(null);
    const { leftAt } = convoRef.current;
    const userItem: Item = {
      id: newId(),
      role: "user",
      text: message,
      messageId,
      sentAt: Date.now(),
      // Not known what the server had: only what it gets from about now on counts.
      after:
        seen.current === undefined && !leftAt
          ? new Date(Date.now() - 60_000).toISOString()
          : latestOf(leftAt, seen.current),
    };
    // A retry replaces the failed attempt's error bubble, and its message.
    const others = (i: Item) => i.role !== "error" && !(i.role === "user" && i.messageId === messageId);
    change((c) => ({ ...c, items: [...c.items.filter(others), userItem] }));
    await posts.current;
    const before = convoRef.current;
    try {
      const res = await sendChat(message, before.history, before.conversationId, undefined, readAutoSave(), {
        stored: !!before.stored,
        messageId,
      });
      if (before.conversationId && gone.current.has(before.conversationId)) {
        // A card tap found the chat deleted meanwhile: the message stays theirs.
        setDraft((typed) => (typed ? `${message}\n${typed}` : message));
        setWasDeleted(true);
        return;
      }
      const at = res.saved !== false && res.seq != null ? { chatId: res.conversation_id, seq: res.seq } : undefined;
      const reply = agentItem(at ? `${at.chatId}:${at.seq}` : newId(), res, [], at);
      const take = (c: Conversation): Conversation => {
        // Notes from cards tapped while the coach answered.
        const answered = res.history.slice(before.history.length).map((m) => JSON.stringify(m));
        const notes = c.history.slice(before.history.length).filter((m) => !answered.includes(JSON.stringify(m)));
        return {
          ...c,
          history: [...res.history, ...notes],
          // A declined first message leaves no chat behind: its id would be unknown.
          conversationId: res.stored || res.history.length ? res.conversation_id : null,
          stored: res.stored ?? false,
          saved: res.saved !== false,
          unsynced: notes.length > 0 && c.unsynced,
          updatedAt: res.updated_at ?? c.updatedAt,
          items: [...c.items, reply],
        };
      };
      // Coach may be closed: then only the cache that awaits this answer takes it.
      keep(take, (c) => c.items.some((i) => i.id === userItem.id));
      if (res.stored && res.saved !== false && before.conversationId) heard(before.conversationId, before.history);
      if (res.reload) await refetch(res.conversation_id);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(String(e), 0);
      // A usage limit (#129, #130): the coach wasn't called; say which limit, kindly.
      const limit = err instanceof LimitError ? err.limit : undefined;
      const id = before.conversationId;
      if (err.status === 404 && id) {
        // Deleted on another device: nothing was asked. The message stays theirs.
        settleOwed(userRef.current, (o) => o.chatId === id);
        change((c) => dropped(c, id, before.updatedAt));
        setDraft((typed) => (typed ? `${message}\n${typed}` : message));
        setWasDeleted(true);
        return;
      }
      if (err.status === null && err.waitedMs >= NOT_SENT_MS) {
        // The connection broke while the coach worked: the answer can still be stored.
        setPending(userItem as UserItem);
        return;
      }
      // Drop the unanswered message; the error bubble offers to send it again.
      change((c) => ({ ...c, items: c.items.filter((i) => i.id !== userItem.id) }));
      if (err.status === 409 && id) await refetch(id); // another device wrote meanwhile
      const bubble: Item = {
        id: newId(),
        role: "error",
        text: err.message,
        offline: err.status === null,
        retry: message,
        messageId,
        limit,
      };
      change((c) => ({ ...c, items: [...c.items, bubble] }));
      if (!limit && (err.status === null || err.status >= 500)) await lookForTurn(before, message);
    } finally {
      setSending(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(draft);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(draft);
    }
  }

  // A card's "Ask for the slower version": a new turn that leaves what the user is typing.
  function askSlower(text: string) {
    const typed = draft;
    void send(text);
    setDraft(typed);
  }

  function quickReply(q: { send: string } | { fill: string; caret: number }) {
    if ("send" in q) return send(q.send);
    setDraft(q.fill);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(q.caret, q.caret);
    });
  }

  const askNewChat = () => void leave(null);

  function askFirst(to: string | null, why: Risk) {
    picked.current = to;
    setRisk(why);
    setConfirming(to === null ? "new" : "open");
  }

  function go(to: string | null) {
    if (to === null) newChat();
    else void openChat(to);
  }

  /** Leave this chat for `to` (null: a new one), without losing anything in
   *  silence: what was done with its cards is sent first, and what the server
   *  lacks after that is asked about. */
  async function leave(to: string | null) {
    if (leavingNow.current) return;
    const { saved, unsynced, conversationId: id } = convoRef.current;
    if (saved === false) return askFirst(to, "messages");
    const owes = () => loadOwed(userRef.current).some((o) => o.chatId === id);
    if (!unsynced && !owes()) return go(to);
    const mine = ++picks.current;
    leavingNow.current = true;
    setLeaving(true);
    await sendOwed();
    let sent = !owes();
    if (sent && id && convoRef.current.conversationId === id && convoRef.current.unsynced) {
      // A note with no card of its own on the server: only the chat can tell.
      sent = await inTime(() => getConversation(id)).then(
        (remote) => !cacheWins(convoRef.current, remote),
        (e) => e instanceof ApiError && e.status === 404,
      );
    } else if (!id) sent = false;
    if (picks.current !== mine || !shown.current) return;
    leavingNow.current = false;
    setLeaving(false);
    if (sent) go(to);
    else askFirst(to, owes() ? "later" : "lost");
  }

  function newChat() {
    // Proposals still open come along to the new chat's "Change waiting" chip.
    change((c) => {
      const waiting = carryOver(c);
      return {
        ...EMPTY,
        waiting: waiting.length ? waiting : undefined,
        leftAt: latestOf(c.updatedAt, seen.current, c.leftAt),
      };
    });
    setWasDeleted(false);
    setConfirming(null);
    inputRef.current?.focus();
  }

  /** Take chat `id` from Past chats. Until it is here nothing can be sent
   *  (`loading`), or a message could end up in the chat that was open before. */
  async function openChat(id: string, tapped = false) {
    // The button that was tapped goes away: the messages take its focus.
    if (tapped) scrollRef.current?.focus({ preventScroll: true });
    const mine = ++picks.current;
    const late = () => picks.current !== mine || !shown.current;
    setConfirming(null);
    setOpening({ id });
    setLoading(true);
    await sendOwed();
    try {
      let remote: StoredChat;
      let since: number;
      do {
        since = away.current;
        await posts.current;
        remote = await inTime(() => getConversation(id));
        if (late()) return;
      } while (since !== away.current);
      change((c) => openPicked(c, withOwed(remote, loadOwed(userRef.current)), seen.current));
      // A delete that still runs is about the chat that was here before.
      deletes.current++;
      setDeleting(false);
      setWasDeleted(false);
      setShowWaiting(false);
      setOpening(null);
      setLoading(false);
    } catch (e) {
      if (late()) return;
      const status = e instanceof ApiError ? e.status : 0;
      setOpening({
        id,
        failed: status === 404 ? "gone" : status === null ? "offline" : "error",
        message: e instanceof ApiError ? e.message : "The chat couldn't be opened.",
      });
    }
  }

  /** Back to the chat on this device, after one that could not be opened. */
  function stopOpening() {
    scrollRef.current?.focus({ preventScroll: true });
    picks.current++;
    setOpening(null);
    setLoading(false);
  }

  /** What stands in the way of a pull: the same as for the pencil, and a finger
   *  that may be about something else. */
  function pullFree(): boolean {
    const { items } = convoRef.current;
    if (!items.length || busy || loading || opening || confirming || leaving || draft) return false;
    if (document.activeElement?.closest(TEXT_FIELD)) return false;
    return document.getSelection()?.isCollapsed !== false;
  }

  function closeConfirm() {
    const opener = (confirming === "open" ? pastRef : confirming === "new" ? newRef : menuRef).current?.querySelector<HTMLElement>("a, button");
    setConfirming(null);
    setDeleteError(null);
    opener?.focus();
  }

  async function deleteChat() {
    const { conversationId: id, updatedAt } = convoRef.current;
    const run = ++deletes.current;
    // By then the user may have opened another chat, or left Coach.
    const here = () => convoRef.current.conversationId === id;
    setDeleting(true);
    setDeleteError(null);
    try {
      await posts.current;
      // Also when the cache doesn't say it is stored: the server may have it.
      if (id) await deleteConversation(id);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) {
        if (here()) setDeleteError("The chat was not deleted. Try again.");
        if (run === deletes.current) setDeleting(false);
        return;
      }
    }
    const wasHere = here();
    if (id) {
      gone.current.add(id);
      settleOwed(userRef.current, (o) => o.chatId === id);
      keep((c) => dropped(c, id, updatedAt, seen.current));
    } else if (wasHere) {
      change((c) => ({ ...EMPTY, waiting: c.waiting, leftAt: latestOf(updatedAt, seen.current, c.leftAt) }));
    }
    if (run === deletes.current) setDeleting(false);
    if (!wasHere) return;
    setConfirming(null);
    if (shown.current) inputRef.current?.focus();
  }

  /** One card note to the server. With a limit: a send waits for `posts`, so a
   *  stalled note must not hold it. The same note sent twice is stored once. */
  async function deliver({ chatId, event }: Owed) {
    const send = () => inTime(() => postCardEvent(chatId, event));
    const over = () => {
      const done = JSON.stringify(event);
      settleOwed(userRef.current, (o) => o.chatId === chatId && JSON.stringify(o.event) === done);
    };
    try {
      await send().catch((e) => (e instanceof ApiError && e.status === 409 ? send() : Promise.reject(e)));
      over();
    } catch (e) {
      // The server has no such card, and never will.
      if (e instanceof ApiError && e.status === 422) over();
      throw e;
    }
  }

  /** Send again what the server has not heard about cards, in order. Stops when
   *  the server can't be reached. A chat whose note did not get through keeps the
   *  later ones too: the last note about a card is the card's state. */
  function sendOwed(which: (o: Owed) => boolean = () => true): Promise<unknown> {
    posts.current = posts.current.then(async () => {
      const held = new Set<string>();
      for (const owed of loadOwed(userRef.current).filter(which)) {
        if (held.has(owed.chatId)) continue;
        try {
          await deliver(owed);
        } catch (e) {
          if (!(e instanceof ApiError) || e.status === null) return;
          if (e.status === 404) chatGone(owed.chatId);
          if (e.status !== 422) held.add(owed.chatId);
        }
      }
    });
    return posts.current;
  }

  /** Store a card's note in the chat's log, after the older ones that its chat
   *  still lacks. When that fails, the cache keeps the note and the next message
   *  carries it. */
  function post(id: string, event: CardEvent) {
    posts.current = posts.current
      .then(async () => {
        const kept = loadOwed(userRef.current).filter((o) => o.chatId === id);
        const at = kept.findIndex((o) => JSON.stringify(o.event) === JSON.stringify(event));
        for (const older of at < 0 ? kept : kept.slice(0, at)) {
          await deliver(older).catch((e) => (e instanceof ApiError && e.status === 422 ? undefined : Promise.reject(e)));
        }
        await deliver({ chatId: id, event });
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) {
          // Deleted on another device, as when a message gets 404.
          chatGone(id);
          return;
        }
        // Its own chat, or the one whose coach should hear of it too.
        keep((c) => (c.history.some((m) => (m as { content?: unknown }).content === event.note) ? { ...c, unsynced: true } : c));
      });
  }

  /** The user did something with a card of reply `itemId`: change the card,
   *  append `note` to the history (the API merges it with the next user message
   *  into one turn), and tell the server. */
  function tap(
    itemId: string,
    apply: (i: AgentItem) => AgentItem,
    note: string,
    card: { type: CardType; index: number; status: string; data?: object },
  ) {
    const before = convoRef.current;
    const item = findAgent(before, itemId);
    if (!item) return;
    const { chatId, seq } = item;
    const event = { note, card: { type: card.type, seq: seq!, index: card.index }, status: card.status, data: card.data };
    // Before anything is sent: the app can close, and the chat can be left.
    if (chatId !== undefined && seq !== undefined) owe(userRef.current, { chatId, event });
    // Coach may be closed by now; the chat in the cache is still this one.
    const same = (c: Conversation) => c.conversationId === before.conversationId;
    keep((c) => ({ ...mapAgent(c, itemId, apply), history: withNote(c.history, note) }), same);
    if (chatId === undefined || seq === undefined) {
      // Not stored: the history carries the note with the next message.
      keep((c) => (c.history.length ? { ...c, unsynced: true } : c), same);
      return;
    }
    const current = chatId === before.conversationId;
    if (current && unsaved(before)) {
      // The next message carries the note; a fetch must not drop it before that.
      keep((c) => ({ ...c, unsynced: true }), same);
      return;
    }
    post(chatId, event);
    // A waiting card from an earlier chat: this chat's coach should hear of it too.
    if (!current && before.stored && before.conversationId && !unsaved(before)) {
      post(before.conversationId, { note });
    }
  }

  /** Update one logged session's card in place, wherever it is in the conversation. */
  function updateLogged(id: number, update: (s: Logged) => Logged, note: string, status: "edited" | "removed" | "linked") {
    const item = convoRef.current.items.find(
      (i): i is AgentItem => i.role === "agent" && i.logged.some((s) => s.id === id),
    );
    const logged = item?.logged.find((s) => s.id === id);
    if (!item || !logged) return;
    // A session from the edit sheet has no card place: keep the one it had, or
    // the server never hears of the edit.
    const { card } = logged;
    const data = { ...update(logged), card: undefined };
    const apply = (i: AgentItem) => ({
      ...i,
      logged: i.logged.map((s) => (s.id === id ? { ...update(s), card: s.card } : s)),
    });
    if (card) tap(item.id, apply, note, { ...card, status, data });
    else change((c) => ({ ...mapAgent(c, item.id, apply), history: withNote(c.history, note), unsynced: true }));
  }

  /** Before a tap writes: true when the card was answered on another device
   *  meanwhile. The screen then shows that, and the caller writes nothing. */
  async function settledAlready(ref: DraftRef, type: ChatCardType): Promise<boolean> {
    await posts.current;
    const card = findCard(convoRef.current, ref, type);
    if (card && card.status !== "open") return true;
    // Answered in another tab on this device, and the server has not heard of it yet.
    const here = answerOwed(loadOwed(userRef.current), ref.place, type);
    if (here) {
      if (card) keep((c) => settledHere(c, card.itemId, here));
      return true;
    }
    const found = await checkCard(convoRef.current, ref, type);
    if (found.state === "open") return false;
    if (found.state === "deleted") chatGone(found.chatId);
    else keep((c) => settledElsewhere(c, card?.itemId ?? ref.itemId, found.chat, found.card));
    return true;
  }

  /** A tap that saves something: `write` runs once for a card, also when its chat
   *  is left and opened again before the first tap has its answer. */
  async function answer(ref: DraftRef, type: ChatCardType, write: () => Promise<void>) {
    const { place } = ref;
    const key = place ? [place.chatId, place.seq, type, place.index].join(":") : ref.key;
    const first = answers.get(key);
    const run = (async () => {
      await first?.catch(() => {});
      if (!(await settledAlready(ref, type))) await write();
    })();
    answers.set(key, run);
    try {
      await run;
    } finally {
      if (answers.get(key) === run) answers.delete(key);
    }
  }

  /** The user answered card `ref`. On the screen the card changes; when its chat
   *  is not here any more, the server hears of it all the same. */
  function settle(
    ref: DraftRef,
    type: ListedCard,
    apply: (i: AgentItem, key: string, index: number) => AgentItem,
    note: string,
    status: string,
    data?: object,
  ) {
    const card = findCard(convoRef.current, ref, type);
    if (card) {
      if (card.status && card.status !== "open") return; // already settled
      tap(card.itemId, (i) => apply(i, card.key, card.index), note, { type, index: card.index, status, data });
      return;
    }
    if (!ref.place || gone.current.has(ref.place.chatId)) return; // a chat that is not stored, or deleted
    const { chatId, seq, index } = ref.place;
    const event = { note, card: { type, seq, index }, status, data };
    away.current++;
    owe(userRef.current, { chatId, event });
    post(chatId, event);
  }

  /** A draft was saved (here or in the Log form) or dismissed: update its card
   *  and tell the coach. A saved draft joins the message's logged sessions. */
  function settleDraft(ref: DraftRef, outcome: { saved: Session } | { dismissed: Draft }) {
    const saved = "saved" in outcome ? outcome.saved : null;
    settle(
      ref,
      "drafts",
      (i, key, index) => ({
        ...i,
        logged: saved ? [...i.logged, { ...saved, card: { type: "drafts" as const, index } }] : i.logged,
        drafts: i.drafts?.map((d) => (d.key === key ? { ...d, status: saved ? "saved" : "dismissed" } : d)),
      }),
      "saved" in outcome ? savedDraftNote(outcome.saved) : dismissedDraftNote(outcome.dismissed),
      saved ? "saved" : "dismissed",
      saved ?? undefined,
    );
  }

  const saveDraft = (ref: DraftRef, draft: Draft) =>
    answer(ref, "drafts", async () => settleDraft(ref, { saved: await createSession(draftInput(draft)) }));

  /** A proposed plan was accepted (stored now) or dismissed: update its card and tell the coach. */
  function settleProposal(ref: DraftRef, outcome: { accepted: Plan } | { dismissed: PlanProposal }) {
    const status = "accepted" in outcome ? ("accepted" as const) : ("dismissed" as const);
    settle(
      ref,
      "proposals",
      (i, key) => ({ ...i, proposals: i.proposals?.map((p) => (p.key === key ? { ...p, status } : p)) }),
      "accepted" in outcome ? acceptedPlanNote(outcome.accepted) : dismissedPlanNote(outcome.dismissed),
      status,
    );
  }

  /** A change proposal was accepted (all or some of it, applied now) or dismissed
   *  (#131): update its card and tell the coach. */
  function settleChange(ref: DraftRef, proposal: PlanChangeProposal, applied: number[] | null) {
    const status = applied ? ("accepted" as const) : ("dismissed" as const);
    settle(
      ref,
      "change_proposals",
      (i, key) => ({
        ...i,
        changes: i.changes?.map((p) => (p.key === key ? { ...p, status, applied: applied ?? undefined } : p)),
      }),
      applied ? acceptedChangeNote(proposal, applied) : dismissedChangeNote(proposal),
      status,
      applied ? { applied } : undefined,
    );
  }

  async function acceptChange(ref: DraftRef, proposal: PlanChangeProposal, indexes: number[]) {
    // The only way the coach's changes are applied: the user's tap (Q5).
    const { accept } = proposal;
    await answer(ref, "change_proposals", async () => {
      await applyPlanChange(proposal.plan.id, { ...accept, changes: indexes.map((i) => accept.changes[i]) });
      settleChange(ref, proposal, indexes);
    });
  }

  /** A profile change was saved or dismissed (#137): update its card and tell the coach. */
  function settleProfileUpdate(ref: DraftRef, update: ProfileUpdate, saved: boolean) {
    const status = saved ? ("saved" as const) : ("dismissed" as const);
    settle(
      ref,
      "profile_updates",
      (i, key) => ({ ...i, profileUpdates: i.profileUpdates?.map((u) => (u.key === key ? { ...u, status } : u)) }),
      saved ? savedProfileNote(update) : dismissedProfileNote(update),
      status,
    );
  }

  /** A suggested note was saved or dismissed: update its card and tell the coach. */
  function settleNote(ref: DraftRef, savedId: number | null) {
    const status = savedId === null ? ("dismissed" as const) : ("saved" as const);
    settle(
      ref,
      "note_proposals",
      (i, key) => ({ ...i, notes: i.notes?.map((n) => (n.key === key ? { ...n, status } : n)) }),
      savedId === null ? dismissedMemoryNote : savedMemoryNote(savedId),
      status,
    );
  }

  async function saveNote(ref: DraftRef, proposal: NoteProposal, text: string) {
    // The only way the coach's note is stored: the user's tap.
    await answer(ref, "note_proposals", async () => {
      const saved = await createNote({ ...proposal.note, text, source: "coach" });
      settleNote(ref, saved.id);
    });
  }

  /** A rule source was decided on its card: keep the card's new state and tell the coach. */
  function settleRule(ref: DraftRef, updated: RuleProposal, decision: RuleDecision) {
    settle(
      ref,
      "rule_proposals",
      (i, key) => ({ ...i, ruleProposals: i.ruleProposals?.map((r) => (r.key === key ? { ...r, proposal: updated } : r)) }),
      ruleNote(updated, decision),
      decision,
      updated,
    );
  }

  /** Not now on a rule card: close it. No call, no note: the proposal stays pending. */
  function closeRule(ref: DraftRef) {
    change((c) =>
      mapAgent(c, ref.itemId, (i) => ({
        ...i,
        ruleProposals: i.ruleProposals?.map((r) => (r.key === ref.key ? { ...r, closed: true } : r)),
      })),
    );
  }

  async function saveProfileUpdate(ref: DraftRef, update: ProfileUpdate) {
    // The only way the coach's change is stored: the user's tap.
    await answer(ref, "profile_updates", async () => {
      await saveProfile(update.changes);
      settleProfileUpdate(ref, update, true);
    });
  }

  async function acceptProposal(ref: DraftRef, proposal: PlanProposal) {
    // The only way a proposed plan is stored: the user's tap (Q5).
    await answer(ref, "proposals", async () => settleProposal(ref, { accepted: await createPlan(proposal.accept) }));
  }

  // Restore after mount (the server render has no localStorage), for the signed-in user only.
  // The cache shows at once; the server's version follows (#220).
  useEffect(() => {
    let cancelled = false;
    currentUserId()
      .catch(() => null)
      .then(async (id) => {
        if (cancelled) return;
        dropLegacyChats();
        setUserId(id);
        userRef.current = id;
        // The demo sends nothing.
        setDataStep(isDemo() || dataSeen(id) ? "seen" : "needed");
        if (id) change(() => loadConversation(id), true);
        read.current = convoRef.current;
        const wait = !!id && blank(convoRef.current);
        picks.current++;
        setOpening(null);
        setHeld(false);
        heldPick.current = undefined;
        leavingNow.current = false;
        setLeaving(false);
        setLoading(wait);
        // A draft reviewed and saved in the Log form: mark its card here.
        const saved = takeSavedDraft();
        if (id && saved) settleDraft(saved.ref, { saved: saved.session });
        // A proposal accepted or dismissed in the preview (#135): mark its card here.
        const settled = takeSettledProposal();
        if (id && settled) settleProposal(settled.ref, settled.outcome);
        setRestored(true);
        if (!id) return;
        // What a chat that was left still owes the server.
        const current = convoRef.current.conversationId;
        if (loadOwed(id).some((o) => o.chatId !== current)) void sendOwed((o) => o.chatId !== current);
        const unanswered = unansweredIn(convoRef.current);
        const handed = takeHandedChat();
        if (handed && !handed.newest && !unanswered) {
          // From an address: which chat is the newest is not known here.
          setOpening(handed.id === null ? null : { id: handed.id });
          setLoading(true);
          handed.newest = (await latestInTime().catch(() => null))?.updated_at ?? "";
          if (cancelled) return;
          setOpening(null);
          setLoading(false);
        }
        if (handed) seen.current = latestOf(seen.current, handed.newest);
        const other = !!handed && (handed.id === null || handed.id !== convoRef.current.conversationId);
        if (unanswered) {
          // The answer is waited for; then the user is asked about the pick.
          heldPick.current = other ? handed.id : undefined;
          setHeld(other);
          setPending(unanswered);
          return;
        }
        if (handed) {
          if (handed.id === null) {
            setLoading(false);
            askNewChat();
          } else if (other) {
            return leave(handed.id);
          } else {
            // The chat that is here already: the newest one must not take its place.
            change((c) => ({ ...c, leftAt: latestOf(c.leftAt, handed.newest) }), true);
          }
        }
        await posts.current;
        const at = version.current;
        const stale = () => cancelled || version.current !== at || sends.current > 0;
        let remote: StoredChat | null;
        try {
          remote = await latestInTime();
          // A chat that was left: its cards as this device left them.
          if (remote && remote.conversation_id !== convoRef.current.conversationId) remote = withOwed(remote, loadOwed(id));
        } catch {
          if (!cancelled) setLoading(false);
          return; // offline, too slow, or saved chats are unavailable: the cache stands
        }
        if (cancelled) return;
        setLoading(false);
        if (stale()) return;
        seen.current = remote?.updated_at ?? null;
        const open = convoRef.current;
        if (openedOlder(open, remote)) {
          // An old chat stays the one that is open: it is brought up to date itself.
          const theirs = await inTime(() => getConversation(open.conversationId!)).catch((e) =>
            e instanceof ApiError && e.status === 404 ? null : undefined,
          );
          if (theirs !== undefined && !stale()) change((c) => onOpen(c, theirs), true);
          return;
        }
        // A cache from before #220 whose chat is not the latest: the server may have it.
        const { conversationId: own, stored, history } = convoRef.current;
        if (remote && own && history.length && !stored && remote.conversation_id !== own) {
          const mine = await getConversation(own).catch(() => null);
          if (mine && !stale()) change((c) => onOpen(c, mine), true);
          return;
        }
        change((c) => onOpen(c, remote), true);
      });
    return () => {
      cancelled = true;
    };
    // Once, on mount: what it calls works on refs and state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While another chat opens, the one on this device is off the screen.
  const items = opening ? [] : convo.items;
  const empty = restored && !loading && items.length === 0;
  const starters = demoReplies ?? [climbToday ? LOG_CLIMB : LOG_RUN, IMPROVING];
  // They make room for the words and for the phone's keyboard.
  const showStarters = empty && !keyboard.keyboardUp && (!!demoReplies || !draft);
  // The paper behind the chip the user tapped (#171); one sheet for the whole chat.
  const [paper, setPaper] = useState<Citation | null>(null);

  // What a card's buttons do, the same in the chat and in the waiting list.
  const handlers = {
    onCite: setPaper,
    onRetry: send,
    onSlower: askSlower,
    onAskMore: () => inputRef.current?.focus(),
    onGone: () => scrollRef.current?.focus({ preventScroll: true }),
    disabled: busy,
    onEdit: setEditing,
    onUndone: (s: Session) => updateLogged(s.id, (old) => ({ ...old, undone: true }), removedNote(s), "removed"),
    onLinkChange: (s: Session, how: LinkChange, link: PlanLink) =>
      updateLogged(s.id, (old) => ({ ...old, plan_link: link }), linkNote(s, how), "linked"),
    onSaveDraft: saveDraft,
    onAcceptProposal: acceptProposal,
    onDismissProposal: (ref: DraftRef, p: PlanProposal) => settleProposal(ref, { dismissed: p }),
    onAcceptChange: acceptChange,
    onDismissChange: (ref: DraftRef, p: PlanChangeProposal) => settleChange(ref, p, null),
    onSaveProfileUpdate: saveProfileUpdate,
    onDismissProfileUpdate: (ref: DraftRef, u: ProfileUpdate) => settleProfileUpdate(ref, u, false),
    onSaveNote: saveNote,
    onDismissNote: (ref: DraftRef) => settleNote(ref, null),
    onRuleDecided: settleRule,
    onRuleNotNow: closeRule,
    onReviewDraft: handDraftToForm,
    onDismissDraft: (ref: DraftRef, draft: Draft) => {
      // A dismissed draft must not reappear in the Log form.
      if (parseHandedDraft(peekDraftForForm())?.ref.key === ref.key) clearDraftForForm();
      settleDraft(ref, { dismissed: draft });
    },
  };

  if (dataStep === "needed") {
    return (
      <DataStep
        onDone={() => {
          if (userRef.current) noteDataSeen(userRef.current);
          agreed.current = true;
          setDataStep("seen");
        }}
      />
    );
  }

  return (
    <>
    {/* Outside the column: its z-10 would keep the sheet under the tab bar. */}
    <PaperSheet citation={paper} onClose={() => setPaper(null)} />
    {/* Coach is a fixed-height column (#144): the document never scrolls; only the
        messages area does, and the composer is its last child, not position: fixed.
        The screen's height under the menu of a wide screen, or down to the
        menu of a phone; while typing on a phone, the visible height
        above the keyboard. */}
    <div
      data-testid="coach"
      data-demo-column={keyboard.height !== null ? "typing" : "rest"}
      style={keyboard.height !== null ? { height: `${keyboard.height}px`, paddingBottom: 0 } : undefined}
      className="fixed inset-x-0 max-md:page-ground top-(--top-menu-h) z-10 flex h-[calc(100dvh-var(--top-menu-h))] flex-col pb-tab-bar [container-type:size]"
    >
      <div className="mx-auto flex min-h-0 w-full max-w-content flex-1 flex-col">
      {/* With very large text over an open keyboard only the words are left. */}
      <div className={`flex-none px-5 pb-1 sm:px-6 ${keyboard.keyboardUp ? "[@container_(max-height:16rem)]:hidden" : ""}`}>
        <PageHeader
          title="Coach"
          actions={
            <>
              <div ref={pastRef}>
                <Link href="/coach/chats" className="inline-flex min-h-[44px] items-center px-3 font-medium whitespace-nowrap underline decoration-control underline-offset-[5px]">
                  {/* No room for the words with very large text. */}
                  <HistoryIcon size={24} className="hidden [@container_(max-width:14rem)]:block" />
                  <span className="[@container_(max-width:14rem)]:sr-only">Past chats</span>
                </Link>
              </div>
              {items.length > 0 && (
                <>
                  <div ref={newRef}>
                    <button
                      type="button"
                      onClick={askNewChat}
                      disabled={busy}
                      aria-label="New chat"
                      title="New chat"
                      className="grid size-[44px] shrink-0 place-items-center rounded-md text-ink disabled:text-faint"
                    >
                      <PencilIcon size={24} />
                    </button>
                  </div>
                  <div ref={menuRef} className="pr-2">
                    <RowMenu
                      label="Chat options"
                      items={[{ label: "Delete chat", disabled: busy, onSelect: () => setConfirming("delete") }]}
                    />
                  </div>
                </>
              )}
            </>
          }
        />
      </div>

      {confirming === "new" && (
        <div className={QUESTION}>
          <ConfirmDelete
            title="New chat"
            question={`Start a new chat? ${AT_RISK[risk]}`}
            confirmLabel="Start new chat"
            busy={false}
            onDelete={newChat}
            onKeep={closeConfirm}
          />
        </div>
      )}

      {confirming === "open" && (
        <div className={QUESTION}>
          <ConfirmDelete
            title="Open the other chat"
            question={`Open the other chat? ${AT_RISK[risk]}`}
            confirmLabel="Open chat"
            busy={false}
            onDelete={() => picked.current && openChat(picked.current, true)}
            onKeep={closeConfirm}
          />
        </div>
      )}

      {confirming === "delete" && (
        <div className={QUESTION}>
          <ConfirmDelete
            title="Delete chat"
            question="Delete this chat for good? Its messages and the proposals waiting in it are removed. Logged sessions stay, and so do saved plans."
            busy={deleting}
            error={deleteError}
            onDelete={deleteChat}
            onKeep={closeConfirm}
          />
        </div>
      )}

      {/* The only scroll container on Coach; contain keeps a fling from
          scrolling the page behind it. A finger that pulls it up past its end
          starts a new chat, as the pencil does. */}
      <PullNewChat
        scrollRef={scrollRef}
        // Not while the user writes: a pull does nothing then, and the words need the room.
        hint={items.length > 0 && !busy && !loading && !confirming && !leaving && !draft && !keyboard.active}
        free={pullFree}
        onPull={askNewChat}
        className="flex scroll-pb-[6rem] flex-col px-5 pt-3 pb-3 *:shrink-0 sm:px-6"
      >
        {convo.waiting && !opening && (
          <>
            <WaitingChip items={convo.waiting} open={showWaiting} onToggle={() => setShowWaiting((v) => !v)} />
            {showWaiting && (
              <ul id="waiting-proposals" aria-label="Waiting for you" className="mb-6 space-y-3">
                {convo.waiting.map((item) => (
                  <li key={item.id}>
                    <Message item={item} {...handlers} />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {loading && !opening?.failed && <ChatLoading />}
        {opening?.failed && (
          <OpenFailed failed={opening.failed} message={opening.message ?? ""} onRetry={() => openChat(opening.id, true)} onBack={stopOpening} hadChat={convo.items.length > 0} />
        )}
        {empty && <CoachHome question={question} />}
        <ol aria-label="Conversation" aria-live="polite" className="space-y-6">
          {items.map((item) => (
            <li key={item.id}>
              <Message item={item} {...handlers} />
            </li>
          ))}
          {busy && (
            <li aria-label="Coach is thinking">
              {demoReplies ? <DemoSteps /> : <Thinking />}
            </li>
          )}
        </ol>
        {/* Always there, so a screen reader hears a line that appears in it. */}
        <div aria-live="polite">
          {leaving && <ChatNote>Sending what you did with the cards here before you leave this chat.</ChatNote>}
          {held && busy && <ChatNote>The coach is still answering here. You can open another chat when the answer is in.</ChatNote>}
          {convo.saved === false && !busy && !opening && (
            <ChatNote>This chat was not saved. It stays on this device and is sent again with your next message.</ChatNote>
          )}
          {wasDeleted && <ChatNote>This chat was deleted. Send your message to start a new one.</ChatNote>}
        </div>
      </PullNewChat>

      <SessionSheet
        session={editing}
        startEditing
        onClose={() => setEditing(null)}
        onChanged={(updated) => {
          const before = editing;
          setEditing(null);
          if (!before) return;
          updateLogged(
            before.id,
            (old) => (updated ? { ...updated, edited: true } : { ...old, undone: true }),
            updated ? editedNote(updated) : removedNote(before),
            updated ? "edited" : "removed",
          );
        }}
      />

      {/* The column's last child (#144): on the tab bar normally; while typing on
          a phone the tab bar hides and the column ends at the keyboard, so the
          composer sits right on it. Opaque (#138): nothing shows through. */}
      <div
        data-testid="composer"
        data-new-chat={(empty && !demoReplies && !keyboard.keyboardUp) || undefined}
        onFocus={keyboard.onFocus}
        onBlur={keyboard.onBlur}
        className={`group/composer flex-none px-5 pt-1 sm:px-6 ${
          // Focused with no on-screen keyboard (e.g. a hardware one): the tab bar
          // is hidden, so keep clear of the home indicator.
          keyboard.active && !keyboard.keyboardUp ? "pb-[max(0.75rem,env(safe-area-inset-bottom))]" : "pb-2"
        }`}
      >
        <PainLine />
        {/* A new chat starts from two boxes, which say what they do. */}
        {showStarters && (
          <div role="group" aria-label="Quick replies" className={`mb-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2 ${
            // With very large text on a phone there is no room for them. The demo has no other way to ask, so there they scroll.
            demoReplies ? "[@container_(max-height:20rem)]:max-h-[25cqh] [@container_(max-height:20rem)]:overflow-y-auto" : "[@container_(max-height:20rem)_and_(max-width:30rem)]:hidden"
          }`}>
            {starters.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => quickReply(q)}
                onMouseDown={(e) => e.preventDefault()} // as for the chips below
                disabled={busy}
                className="flex min-h-14 flex-col justify-center rounded-md bg-surface px-4 py-2 text-left disabled:text-faint"
              >
                <span className="font-semibold">{q.label}</span>{" "}
                {"note" in q && <span className="text-meta text-ink-muted">{q.note}</span>}
              </button>
            ))}
          </div>
        )}
        {/* In a conversation: chips in a row that scrolls sideways. 40 px chips with
            a 48 px hit area (HIT_AREA_Y). */}
        {items.length > 0 && (
        <div
          className={
            demoReplies
              ? "mb-2 flex flex-wrap justify-center gap-2 py-1"
              : // Without room for them (large text, or a small phone's keyboard) the messages come first.
                "[@container_(max-height:20rem)]:hidden scrollbar-none -mx-5 mb-1 flex gap-2 overflow-x-auto px-5 py-1 sm:-mx-6 sm:px-6"
          }
          role="group"
          aria-label="Quick replies"
        >
          {(demoReplies ?? QUICK_REPLIES).map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => quickReply(q)}
              // A tapped suggestion takes no focus. Focus turns on the phone's keyboard
              // mode, which moves the chip before the tap lands on it, so the first tap was lost.
              onMouseDown={(e) => e.preventDefault()}
              disabled={busy || loading}
              className={`${HIT_AREA_Y} min-h-10 shrink-0 rounded-md border border-control px-3 text-sm font-medium whitespace-nowrap text-ink disabled:border-line disabled:text-faint`}
            >
              {q.label}
            </button>
          ))}
        </div>
        )}
        {/* One outlined bar, 56 px, with the send button inside it. */}
        <form
          onSubmit={onSubmit}
          className="flex min-h-14 items-end gap-2 rounded-md border border-control bg-canvas py-1 pr-1 pl-4 focus-within:border-accent"
        >
          <label htmlFor="message" className="sr-only">
            Message
          </label>
          <textarea
            id="message"
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={demoReplies ? "Tap a question above" : items.length || opening ? "Ask more" : "Message"}
            className="field-sizing-content max-h-[min(9rem,30dvh)] min-h-12 flex-1 resize-none bg-transparent py-3 text-base placeholder:text-ink-muted focus:outline-none focus-visible:outline-none"
          />
          <button
            type="submit"
            disabled={!restored || loading || busy || leaving || !draft.trim()}
            aria-label="Send"
            className="grid size-12 shrink-0 place-items-center rounded-md bg-accent text-on-accent transition disabled:bg-transparent disabled:text-faint"
          >
            <SendIcon size={20} />
          </button>
        </form>
      </div>
      </div>
    </div>
    </>
  );
}

/** The latest chat on its way to a browser without a cache: the shape of one
 *  turn, the message right and the reply left. */
function ChatLoading() {
  return (
    <div role="status" aria-label="Loading your chat" className="space-y-4 pt-2">
      <Skeleton radius="lg" className="ml-auto h-12 w-3/5" />
      <div className="space-y-2">
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
}

/** The message holds something to look at besides its words. */
const hasCards = (i: AgentItem) =>
  [i.logged, i.drafts, i.proposals, i.changes, i.profileUpdates, i.notes, i.ruleProposals].some((list) => !!list?.length);

/** A calm line about the chat itself: words and an icon, not colour alone. */
function ChatNote({ children }: { children: string }) {
  return (
    <p className="mt-4 flex items-start gap-2 text-sm text-ink-muted">
      <InfoIcon size={16} className="mt-1 shrink-0" />
      {children}
    </p>
  );
}

/** A card answered in a chat from before chats were stored: what it was, no buttons. */
function Answered({ what, label }: { what: string; label: string }) {
  return (
    <section aria-label={`Answered earlier: ${label}`} className="border-t border-line-strong pt-3 text-ink-muted">
      <p className="text-meta">Answered earlier · {what}</p>
      <p {...SENSITIVE} className="line-clamp-2 text-sm">
        {label}
      </p>
    </section>
  );
}

/** A new chat: the logo, still and dim, and the one question of the day under it.
 *  No greeting, and nothing that pretends to listen. */
function CoachHome({ question }: { question: string }) {
  return (
    <section aria-labelledby="coach-question" className="flex flex-1 flex-col items-center justify-center gap-4 py-4 text-center">
      <Logo size={64} className="shrink-0 opacity-50" />
      <h2 {...SENSITIVE} id="coach-question" className="max-w-[24ch] text-lg font-medium text-balance text-ink-muted">
        {question}
      </h2>
    </section>
  );
}

/** A chat from Past chats that could not be opened. The chat on this device is a
 *  tap away, untouched. */
function OpenFailed({
  failed,
  message,
  onRetry,
  onBack,
  hadChat,
}: {
  failed: "gone" | "offline" | "error";
  message: string;
  onRetry: () => void;
  onBack: () => void;
  /** Coach had a chat with messages, and not a new one. */
  hadChat: boolean;
}) {
  return (
    <>
      {failed === "gone" ? (
        <div role="alert">
          <EmptyState icon={<InfoIcon size={26} />} title="This chat was deleted" action={<ButtonLink href="/coach/chats">Past chats</ButtonLink>}>
            It was removed on another device, or here a while ago.
          </EmptyState>
        </div>
      ) : (
        <ErrorState offline={failed === "offline"} message={message} onRetry={onRetry} />
      )}
      <div className="flex justify-center">
        <Button variant="text" onClick={onBack}>
          {hadChat ? "Back to the last chat" : "Start a new chat"}
        </Button>
      </div>
    </>
  );
}

/** "Change waiting: move intervals to Friday": proposals from an earlier chat,
 *  carried over by New chat. The chip opens their cards right here. */
function WaitingChip({
  items,
  open,
  onToggle,
}: {
  items: AgentItem[];
  open: boolean;
  onToggle: () => void;
}) {
  const pending = pendingIn(items);
  if (!pending.length && !open) return null;
  return (
    <div className="mb-3 flex justify-center">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        {...REVEAL_UNIT}
        aria-controls="waiting-proposals"
        className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-md border border-line bg-elevated py-1 pr-4 pl-2 text-meta text-ink"
      >
        {pending.length > 0 && (
          <span {...SENSITIVE} className="grid size-7 shrink-0 place-items-center rounded-sm bg-accent text-xs font-semibold text-on-accent">
            {pending.length}
          </span>
        )}
        <span {...SENSITIVE} className="truncate">{pending.length ? pendingLabel(pending[0]) : "Hide reviewed changes"}</span>
      </button>
    </div>
  );
}

function Message({
  item,
  onCite,
  onRetry,
  disabled,
  onEdit,
  onUndone,
  onLinkChange,
  onSaveDraft,
  onAcceptProposal,
  onDismissProposal,
  onAcceptChange,
  onDismissChange,
  onSaveProfileUpdate,
  onDismissProfileUpdate,
  onSaveNote,
  onDismissNote,
  onRuleDecided,
  onRuleNotNow,
  onReviewDraft,
  onDismissDraft,
  onSlower,
  onAskMore,
  onGone,
}: {
  item: Item;
  onCite: (c: Citation) => void;
  onRetry: (text: string, messageId?: string) => void;
  onSlower: (text: string) => void;
  /** "Ask for something else" on a proposal: the user says what in the message field. */
  onAskMore: () => void;
  /** A card went away with its button: the focus stays with the messages. */
  onGone: () => void;
  disabled: boolean;
  onEdit: (s: Session) => void;
  onUndone: (s: Session) => void;
  onLinkChange: (s: Session, change: LinkChange, link: PlanLink) => void;
  onSaveDraft: (ref: DraftRef, d: Draft) => Promise<void>;
  onAcceptProposal: (ref: DraftRef, p: PlanProposal) => Promise<void>;
  onDismissProposal: (ref: DraftRef, p: PlanProposal) => void;
  onAcceptChange: (ref: DraftRef, p: PlanChangeProposal, indexes: number[]) => Promise<void>;
  onDismissChange: (ref: DraftRef, p: PlanChangeProposal) => void;
  onSaveProfileUpdate: (ref: DraftRef, u: ProfileUpdate) => Promise<void>;
  onDismissProfileUpdate: (ref: DraftRef, u: ProfileUpdate) => void;
  onSaveNote: (ref: DraftRef, p: NoteProposal, text: string) => Promise<void>;
  onDismissNote: (ref: DraftRef) => void;
  onRuleDecided: (ref: DraftRef, p: RuleProposal, decision: RuleDecision) => void;
  onRuleNotNow: (ref: DraftRef) => void;
  onReviewDraft: (ref: DraftRef, d: Draft) => void;
  onDismissDraft: (ref: DraftRef, d: Draft) => void;
}) {
  if (item.role === "user") {
    return (
      <div className="flex justify-end">
        <p {...SENSITIVE} className="max-w-[85%] rounded-bubble bg-accent-soft px-4 py-3 whitespace-pre-wrap [overflow-wrap:anywhere] sm:max-w-[28rem]">
          <span className="sr-only">You: </span>
          {item.text}
        </p>
      </div>
    );
  }
  if (item.role === "error" && item.limit) {
    return <LimitNotice limit={item.limit} message={item.retry} />;
  }
  if (item.role === "error" && item.unanswered) {
    return (
      <div>
        <ChatNote>{item.text}</ChatNote>
        <Button variant="text" className="-ml-3" onClick={() => onRetry(item.retry, item.messageId)} disabled={disabled}>
          Send again
        </Button>
      </div>
    );
  }
  if (item.role === "error") {
    return (
      <div role="alert" className="rounded-md bg-danger-soft p-4">
        <p className="font-semibold text-danger">
          {item.offline ? "Can't reach the backend" : "That didn't go through"}
        </p>
        <p className="mt-1 text-ink-muted">
          {item.offline ? <OfflineHint /> : item.text}
        </p>
        <p {...SENSITIVE} className="mt-2 line-clamp-2 text-ink [overflow-wrap:anywhere]">&ldquo;{item.retry}&rdquo;</p>
        <Button variant="outline" className="mt-3" onClick={() => onRetry(item.retry, item.messageId)} disabled={disabled}>
          Send again
        </Button>
      </div>
    );
  }
  const limit = appLimit(item.text);
  return (
    <div className="space-y-3">
      <DemoAnswerNote text={item.text} />
      {item.logged.map((s) =>
        s.closed ? (
          <Answered key={s.id} what="logged session" label={sessionSummary(s)} />
        ) : (
        <LoggedSessionCard
          key={s.id}
          session={s}
          edited={s.edited}
          undone={s.undone}
          onEdit={() => onEdit(s)}
          onUndone={() => onUndone(s)}
          onLinkChange={(change, link) => onLinkChange(s, change, link)}
        />
        ),
      )}
      {item.drafts
        ?.filter((d) => d.status === "closed")
        .map(({ key, draft }) => (
          <Answered key={key} what="draft" label={sessionSummary(asSession(draft))} />
        ))}
      {item.drafts
        ?.filter((d) => d.status === "open")
        .map(({ key, draft }) => {
          const ref = cardRef(item, "drafts", key);
          return (
            <DraftCard
              key={key}
              draft={draft}
              onSave={() => onSaveDraft(ref, draft)}
              onReview={() => onReviewDraft(ref, draft)}
              onDismiss={() => {
                onDismissDraft(ref, draft);
                onGone();
              }}
            />
          );
        })}
      {item.profileUpdates?.map(({ key, update, status }) => {
        const ref = cardRef(item, "profile_updates", key);
        if (status === "closed") return <Answered key={key} what="profile change" label={profileChange(update)} />;
        return (
          <ProfileUpdateCard
            key={key}
            update={update}
            status={status}
            onSave={() => onSaveProfileUpdate(ref, update)}
            onDismiss={() => {
              onDismissProfileUpdate(ref, update);
              onGone();
            }}
          />
        );
      })}
      {item.notes?.map(({ key, proposal, status }) => {
        const ref = cardRef(item, "note_proposals", key);
        if (status === "closed") return <Answered key={key} what="suggested note" label={proposal.note.text} />;
        return (
          <NoteProposalCard
            key={key}
            proposal={proposal}
            status={status}
            onSave={(text) => onSaveNote(ref, proposal, text)}
            onDismiss={() => {
              onDismissNote(ref);
              onGone();
            }}
          />
        );
      })}
      {item.ruleProposals?.map(({ key, proposal, closed, settled }) =>
        settled ? (
          <Answered key={key} what="rule source" label={`${ruleName(proposal.code)}: ${proposal.cite}`} />
        ) : closed ? (
          <p key={key} className="min-w-0 text-sm text-ink-muted">
            {ruleName(proposal.code)}: source left for later.{" "}
            <Link href="/you/rules" className="inline-flex min-h-11 items-center font-semibold text-accent underline-offset-2 hover:underline">
              Plan rules
            </Link>
          </p>
        ) : (
          <RuleProposalCard
            key={key}
            proposal={proposal}
            inChat
            onNotNow={() => onRuleNotNow({ itemId: item.id, key })}
            onDecided={(updated, decision) => onRuleDecided(cardRef(item, "rule_proposals", key), updated, decision)}
          />
        ),
      )}
      {item.proposals?.map(({ key, proposal, status }) => {
        const ref = cardRef(item, "proposals", key);
        if (status === "closed") return <Answered key={key} what="proposed plan" label={proposal.plan.name} />;
        return (
          <PlanProposalCard
            key={key}
            proposal={proposal}
            status={status}
            onAccept={() => onAcceptProposal(ref, proposal)}
            onDismiss={() => {
              onDismissProposal(ref, proposal);
              onGone();
            }}
            onAskMore={onAskMore}
            onView={() => handProposalToPreview(ref, proposal)}
            onCite={onCite}
            onSlower={() => onSlower("Make the slower version of this plan.")}
            slowerDisabled={disabled}
          />
        );
      })}
      {item.changes?.map(({ key, proposal, status, applied }) => {
        const ref = cardRef(item, "change_proposals", key);
        if (status === "closed") return <Answered key={key} what="plan change" label={proposal.plan.name} />;
        return (
          <PlanChangeCard
            key={key}
            proposal={proposal}
            status={status}
            applied={applied}
            onAccept={(indexes) => onAcceptChange(ref, proposal, indexes)}
            onDismiss={() => {
              onDismissChange(ref, proposal);
              onGone();
            }}
            onAskMore={onAskMore}
            onCite={onCite}
            onSlower={() => onSlower("Make the slower version of this change.")}
            slowerDisabled={disabled}
          />
        );
      })}
      {/* A waiting proposal carried over from an earlier chat has no text of its own. */}
      {item.text && (
        <>
          <div {...SENSITIVE} data-answer-text="" className="leading-relaxed [overflow-wrap:anywhere]">
            <span className="sr-only">Coach: </span>
            {limit && <AppLimitNote limit={limit} />}
            {/* A card, or the app's limit, leads its message: then the other words stay normal. */}
            <Markdown
              lead={!limit && !hasCards(item)}
              text={limit ? limit.answer : item.text}
              cite={(id) => <CitationChip citation={chipFor(id, item.citations)} onOpen={onCite} />}
            />
          </div>
          <AnswerSources text={item.text} citations={item.citations} onOpen={onCite} />
        </>
      )}
    </div>
  );
}

/** A usage limit stopped the coach (#129, #130). Not an error and never blame:
 *  what happened, when it's back, that logging still works, and for the
 *  monthly budget an optional "Support the app" link (SUPPORT_URL). The words
 *  live in lib/limits.ts. */
function LimitNotice({ limit, message }: { limit: LimitBody; message: string }) {
  const { title, text } = limitMessage(limit);
  return (
    <div role="status" className="border-t border-line-strong pt-3">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-ink-muted">{text}</p>
      <p {...SENSITIVE} className="mt-2 line-clamp-2 text-ink [overflow-wrap:anywhere]">&ldquo;{message}&rdquo;</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ButtonLink variant="outline" href="/log">
          Log a session
        </ButtonLink>
        {limit.limit === "global_month" && limit.support_url && (
          <a
            href={limit.support_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center px-3 font-medium underline decoration-control underline-offset-[5px]"
          >
            {SUPPORT_LABEL}
          </a>
        )}
      </div>
    </div>
  );
}

/** While the coach writes: plain words, no blinking dots (DESIGN.md, "Defaults we avoid"). */
function Thinking() {
  return (
    <p className="flex h-8 items-center text-ink-muted" aria-hidden="true">
      Writing a reply
    </p>
  );
}
