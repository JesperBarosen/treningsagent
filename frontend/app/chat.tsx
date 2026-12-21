"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { CoachOrb } from "@/components/coach-orb";
import { MicIcon, PlusIcon, SendIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { LoggedSessionCard } from "@/components/session-card";
import type { LinkChange } from "@/components/plan-link-notice";
import { Button, HIT_AREA_Y, OfflineHint } from "@/components/states";
import { asSession, DraftCard } from "@/components/draft-card";
import Link from "next/link";
import { PlanChangeCard, type ChangeStatus } from "@/components/plan-change-card";
import { PlanProposalCard } from "@/components/plan-proposal-card";
import { CitationChip, PaperSheet } from "@/components/paper-sheet";
import { chipFor } from "@/lib/citations";
import { ProfileUpdateCard } from "@/components/profile-update-card";
import { RuleProposalCard } from "@/components/rule-proposal-card";
import { changeLines } from "@/lib/profile";
import {
  ApiError,
  applyPlanChange,
  createPlan,
  createSession,
  draftInput,
  getPlans,
  getSessions,
  LimitError,
  sendChat,
  type Citation,
  type Draft,
  type Plan,
  type PlanChangeProposal,
  type PlanLink,
  type PlanProposal,
  type ProfileUpdate,
  type RuleDecision,
  type RuleProposal,
  saveProfile,
  type Session,
} from "@/lib/api";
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
import { dropLegacyChats, loadChat, saveChat } from "@/lib/chat-storage";
import { useComposerKeyboard } from "@/lib/keyboard";
import { SENSITIVE } from "@/lib/discreet";
import { currentUserId } from "@/lib/supabase/client";
import { sessionSummary, todayIso } from "@/lib/format";
import { hasOpenProposal, pendingIn, pendingLabel } from "@/lib/coach-pending";
import { usePrefersReducedMotion } from "@/lib/motion";
import { coachQuestion, orbSize, todayPlan } from "@/lib/today";
import { Markdown } from "@/lib/markdown";
import { SessionSheet } from "./sessions/session-sheet";

/** A session the agent logged, as its card shows it now: changed or undone from the card. */
type Logged = Session & { edited?: boolean; undone?: boolean };

/** A draft the agent made (N4) and what the user did with it. Saved drafts move
 *  into `logged`, so their card gets Edit and Undo like any logged session. */
type DraftItem = { key: string; draft: Draft; status: "open" | "saved" | "dismissed" };

/** A plan the coach proposed (#119) and what the user did with it. Only Accept stores it. */
type ProposalItem = { key: string; proposal: PlanProposal; status: "open" | "accepted" | "dismissed" };

/** Changes the coach proposed to the current plan (#131); `applied` holds the
 *  indexes Accept applied (all, or the ones ticked in Review). */
type ChangeItem = { key: string; proposal: PlanChangeProposal; status: ChangeStatus; applied?: number[] };

/** A profile change the coach proposed (#137) and what the user did with it. Only Save stores it. */
type ProfileUpdateItem = { key: string; update: ProfileUpdate; status: "open" | "saved" | "dismissed" };

/** A source for a plan rule the coach proposed: stored as waiting; its card
 *  holds the latest decision. `closed`: the user chose Not now, and the
 *  proposal stays pending under You → Plan rules. */
type RuleItem = { key: string; proposal: RuleProposal; closed?: boolean };

type Item =
  | { id: string; role: "user"; text: string }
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
      /** The claims the reply cites (#171); its [[claim id]] markers show as chips. */
      citations?: Citation[];
    }
  | { id: string; role: "error"; text: string; offline: boolean; retry: string; limit?: LimitBody };

type AgentItem = Extract<Item, { role: "agent" }>;

/** `waiting`: coach messages from earlier chats that still hold a plan or a
 *  change to decide on. "New chat" carries them over, so a proposal isn't lost
 *  with its chat; they open from the "Change waiting" chip (redesign, #182). */
type Conversation = { items: Item[]; history: unknown[]; conversationId: string | null; waiting?: AgentItem[] };

const EMPTY: Conversation = { items: [], history: [], conversationId: null };

/** Only the proposals and changes still open, without the message around them. */
function keepOpen(i: AgentItem): AgentItem {
  return {
    id: i.id,
    role: "agent",
    text: "",
    logged: [],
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
function mapAgent(c: Conversation, itemId: string, change: (i: AgentItem) => AgentItem): Conversation {
  const map = <T extends Item>(list: T[]) => list.map((i) => (i.id === itemId && i.role === "agent" ? change(i) : i)) as T[];
  return { ...c, items: map(c.items), waiting: c.waiting && map(c.waiting) };
}

/** The coach message `itemId`, in the chat or in the waiting list. */
const findAgent = (c: Conversation, itemId: string) =>
  [...c.items, ...(c.waiting ?? [])].find((i): i is AgentItem => i.id === itemId && i.role === "agent");

/** Starters fill the input (the user adds their numbers); questions send at once. */
const QUICK_REPLIES = [
  { label: "Log a run", fill: "Ran  km in  min today, effort " , caret: 4 },
  { label: "Log climbing", fill: "Climbed for  min today, effort . Climbs: ", caret: 12 },
  { label: "Am I improving?", send: "Am I improving?" },
  { label: "This week's load", send: "How is my training load this week?" },
] as const;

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
  history.length ? [...history, { role: "user", content: note }] : history;

/** The conversation without error bubbles (limit notices included): they
 *  describe a moment, not the chat, so they're neither saved nor restored (#144). */
export const withoutErrors = (c: Conversation): Conversation => ({
  ...c,
  items: c.items.filter((i) => i.role !== "error"),
});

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

export function Chat() {
  const [convo, setConvo] = useState<Conversation>(EMPTY);
  const [restored, setRestored] = useState(false);
  // Whose chat this is: it is saved under their id, so another account never restores it.
  const [userId, setUserId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  // The logged session whose sheet is open in edit mode, from its card's Edit.
  const [editing, setEditing] = useState<Session | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The messages area: the only thing on Coach that scrolls (#144).
  const scrollRef = useRef<HTMLDivElement>(null);
  const keyboard = useComposerKeyboard();
  // A new chat's one question, from today's plan and what is logged today. An
  // extra: on any error it stays the open question.
  const [question, setQuestion] = useState(() => coachQuestion({ kind: "no-plan" }, false));
  const [showWaiting, setShowWaiting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const today = todayIso();
    Promise.allSettled([getPlans(controller.signal), getSessions(1, controller.signal)]).then(([plans, sessions]) => {
      if (controller.signal.aborted) return;
      const plan = plans.status === "fulfilled" ? (plans.value?.current ?? null) : null;
      const logged =
        sessions.status === "fulfilled" && Array.isArray(sessions.value) && sessions.value.some((s) => s.date === today);
      setQuestion(coachQuestion(todayPlan(plan, today), logged));
    });
    return () => controller.abort();
  }, []);

  // Restore after mount (the server render has no localStorage), for the signed-in user only.
  useEffect(() => {
    let cancelled = false;
    currentUserId()
      .catch(() => null)
      .then((id) => {
        if (cancelled) return;
        dropLegacyChats();
        setUserId(id);
        if (id) setConvo(loadConversation(id));
        // A draft reviewed and saved in the Log form: mark its card here.
        const saved = takeSavedDraft();
        if (id && saved) settleDraft(saved.ref, { saved: saved.session });
        // A proposal accepted or dismissed in the preview (#135): mark its card here.
        const settled = takeSettledProposal();
        if (id && settled) settleProposal(settled.ref, settled.outcome);
        setRestored(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Limit notices and other error bubbles are temporary (#144): never saved,
    // so a reload doesn't bring back a notice that may no longer apply.
    if (restored && userId) saveChat(userId, withoutErrors(convo));
  }, [convo, restored, userId]);

  // The last message sits right above the composer: keep the messages area
  // scrolled to its end on a new message and when the keyboard opens or the
  // visible height changes (#144). The document itself never scrolls.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [convo.items.length, sending, keyboard.active, keyboard.height]);

  async function send(text: string) {
    const message = text.trim();
    if (!message || sending) return;
    setDraft("");
    setSending(true);
    setConvo((c) => ({
      ...c,
      // A retry replaces the failed attempt's error bubble.
      items: [...c.items.filter((i) => i.role !== "error"), { id: newId(), role: "user", text: message }],
    }));
    try {
      const res = await sendChat(message, convo.history, convo.conversationId, undefined, readAutoSave());
      const drafts = (res.drafts ?? []).map((draft) => ({ key: newId(), draft, status: "open" as const }));
      const proposals = (res.proposals ?? []).map((proposal) => ({ key: newId(), proposal, status: "open" as const }));
      const changes = (res.change_proposals ?? []).map((proposal) => ({ key: newId(), proposal, status: "open" as const }));
      const profileUpdates = (res.profile_updates ?? []).map((update) => ({ key: newId(), update, status: "open" as const }));
      const ruleProposals = (res.rule_proposals ?? []).map((proposal) => ({ key: newId(), proposal }));
      setConvo((c) => ({
        history: res.history,
        conversationId: res.conversation_id,
        items: [
          ...c.items,
          {
            id: newId(),
            role: "agent",
            text: res.reply,
            logged: res.logged_sessions ?? [],
            drafts,
            proposals,
            changes,
            profileUpdates,
            ruleProposals,
            citations: res.citations ?? [],
          },
        ],
      }));
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(String(e), 0);
      // A usage limit (#129, #130): the coach wasn't called; say which limit, kindly.
      const limit = err instanceof LimitError ? err.limit : undefined;
      setConvo((c) => ({
        ...c,
        // Drop the unanswered message; the error bubble offers to send it again.
        items: [
          ...c.items.slice(0, -1),
          { id: newId(), role: "error", text: err.message, offline: err.status === null, retry: message, limit },
        ],
      }));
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

  function quickReply(q: (typeof QUICK_REPLIES)[number]) {
    if ("send" in q) return send(q.send);
    setDraft(q.fill);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(q.caret, q.caret);
    });
  }

  function newChat() {
    // Proposals still open come along to the new chat's "Change waiting" chip.
    setConvo((c) => {
      const waiting = carryOver(c);
      return waiting.length ? { ...EMPTY, waiting } : EMPTY;
    });
    inputRef.current?.focus();
  }

  /** The mic on the orb and the pill: there's no voice yet, so both open the
   *  keyboard (whose own dictation works) with the field focused. */
  function focusComposer() {
    inputRef.current?.focus();
  }

  /** Update one logged session's card in place, wherever it is in the conversation,
   *  and tell the coach: `note` is appended to the stored history as a user
   *  message, so the next /chat turn knows the session changed outside the chat.
   *  (The API merges consecutive user messages into one turn.) */
  function updateLogged(id: number, change: (s: Logged) => Logged, note: string) {
    setConvo((c) => ({
      ...c,
      history: withNote(c.history, note),
      items: c.items.map((i) =>
        i.role === "agent" ? { ...i, logged: i.logged.map((s) => (s.id === id ? change(s) : s)) } : i,
      ),
    }));
  }

  /** A draft was saved (here or in the Log form) or dismissed: update its card
   *  and tell the coach. A saved draft joins the message's logged sessions. */
  function settleDraft(ref: DraftRef, outcome: { saved: Session } | { dismissed: Draft }) {
    setConvo((c) => {
      const found = c.items.some(
        (i) => i.id === ref.itemId && i.role === "agent" && i.drafts?.some((d) => d.key === ref.key && d.status === "open"),
      );
      if (!found) return c; // already settled, or a cleared chat
      const note = "saved" in outcome ? savedDraftNote(outcome.saved) : dismissedDraftNote(outcome.dismissed);
      return {
        ...c,
        history: withNote(c.history, note),
        items: c.items.map((i) =>
          i.id !== ref.itemId || i.role !== "agent"
            ? i
            : {
                ...i,
                logged: "saved" in outcome ? [...i.logged, outcome.saved] : i.logged,
                drafts: i.drafts?.map((d) =>
                  d.key === ref.key ? { ...d, status: "saved" in outcome ? "saved" : "dismissed" } : d,
                ),
              },
        ),
      };
    });
  }

  async function saveDraft(ref: DraftRef, draft: Draft) {
    const saved = await createSession(draftInput(draft));
    settleDraft(ref, { saved });
  }

  /** A proposed plan was accepted (stored now) or dismissed: update its card and tell the coach. */
  function settleProposal(ref: DraftRef, outcome: { accepted: Plan } | { dismissed: PlanProposal }) {
    setConvo((c) => {
      const open = findAgent(c, ref.itemId)?.proposals?.some((p) => p.key === ref.key && p.status === "open");
      if (!open) return c; // already settled, or a cleared chat
      const note = "accepted" in outcome ? acceptedPlanNote(outcome.accepted) : dismissedPlanNote(outcome.dismissed);
      const settled = mapAgent(c, ref.itemId, (i) => ({
        ...i,
        proposals: i.proposals?.map((p) =>
          p.key === ref.key ? { ...p, status: "accepted" in outcome ? ("accepted" as const) : ("dismissed" as const) } : p,
        ),
      }));
      return { ...settled, history: withNote(c.history, note) };
    });
  }

  /** A change proposal was accepted (all or some of it, applied now) or dismissed
   *  (#131): update its card and tell the coach. */
  function settleChange(ref: DraftRef, proposal: PlanChangeProposal, applied: number[] | null) {
    setConvo((c) => {
      const open = findAgent(c, ref.itemId)?.changes?.some((p) => p.key === ref.key && p.status === "open");
      if (!open) return c; // already settled, or a cleared chat
      const settled = mapAgent(c, ref.itemId, (i) => ({
        ...i,
        changes: i.changes?.map((p) =>
          p.key === ref.key
            ? { ...p, status: applied ? ("accepted" as const) : ("dismissed" as const), applied: applied ?? undefined }
            : p,
        ),
      }));
      return {
        ...settled,
        history: withNote(c.history, applied ? acceptedChangeNote(proposal, applied) : dismissedChangeNote(proposal)),
      };
    });
  }

  async function acceptChange(ref: DraftRef, proposal: PlanChangeProposal, indexes: number[]) {
    // The only way the coach's changes are applied: the user's tap (Q5).
    const { accept } = proposal;
    await applyPlanChange(proposal.plan.id, { ...accept, changes: indexes.map((i) => accept.changes[i]) });
    settleChange(ref, proposal, indexes);
  }

  /** A profile change was saved or dismissed (#137): update its card and tell the coach. */
  function settleProfileUpdate(ref: DraftRef, update: ProfileUpdate, saved: boolean) {
    setConvo((c) => {
      const open = c.items.some(
        (i) => i.id === ref.itemId && i.role === "agent" && i.profileUpdates?.some((u) => u.key === ref.key && u.status === "open"),
      );
      if (!open) return c;
      return {
        ...c,
        history: withNote(c.history, saved ? savedProfileNote(update) : dismissedProfileNote(update)),
        items: c.items.map((i) =>
          i.id !== ref.itemId || i.role !== "agent"
            ? i
            : {
                ...i,
                profileUpdates: i.profileUpdates?.map((u) =>
                  u.key === ref.key ? { ...u, status: saved ? "saved" : "dismissed" } : u,
                ),
              },
        ),
      };
    });
  }

  /** A rule source was decided on its card: keep the card's new state and tell the coach. */
  function settleRule(ref: DraftRef, updated: RuleProposal, decision: RuleDecision) {
    setConvo((c) => ({
      ...mapAgent(c, ref.itemId, (i) => ({
        ...i,
        ruleProposals: i.ruleProposals?.map((r) => (r.key === ref.key ? { ...r, proposal: updated } : r)),
      })),
      history: withNote(c.history, ruleNote(updated, decision)),
    }));
  }

  /** Not now on a rule card: close it. No call, no note: the proposal stays pending. */
  function closeRule(ref: DraftRef) {
    setConvo((c) =>
      mapAgent(c, ref.itemId, (i) => ({
        ...i,
        ruleProposals: i.ruleProposals?.map((r) => (r.key === ref.key ? { ...r, closed: true } : r)),
      })),
    );
  }

  async function saveProfileUpdate(ref: DraftRef, update: ProfileUpdate) {
    // The only way the coach's change is stored: the user's tap.
    await saveProfile(update.changes);
    settleProfileUpdate(ref, update, true);
  }

  async function acceptProposal(ref: DraftRef, proposal: PlanProposal) {
    // The only way a proposed plan is stored: the user's tap (Q5).
    const plan = await createPlan(proposal.accept);
    settleProposal(ref, { accepted: plan });
  }

  const empty = restored && convo.items.length === 0;
  // The paper behind the chip the user tapped (#171); one sheet for the whole chat.
  const [paper, setPaper] = useState<Citation | null>(null);

  // What a card's buttons do, the same in the chat and in the waiting list.
  const handlers = {
    onCite: setPaper,
    onRetry: send,
    disabled: sending,
    onEdit: setEditing,
    onUndone: (s: Session) => updateLogged(s.id, (old) => ({ ...old, undone: true }), removedNote(s)),
    onLinkChange: (s: Session, change: LinkChange, link: PlanLink) =>
      updateLogged(s.id, (old) => ({ ...old, plan_link: link }), linkNote(s, change)),
    onSaveDraft: saveDraft,
    onAcceptProposal: acceptProposal,
    onDismissProposal: (ref: DraftRef, p: PlanProposal) => settleProposal(ref, { dismissed: p }),
    onAcceptChange: acceptChange,
    onDismissChange: (ref: DraftRef, p: PlanChangeProposal) => settleChange(ref, p, null),
    onSaveProfileUpdate: saveProfileUpdate,
    onDismissProfileUpdate: (ref: DraftRef, u: ProfileUpdate) => settleProfileUpdate(ref, u, false),
    onRuleDecided: settleRule,
    onRuleNotNow: closeRule,
    onReviewDraft: handDraftToForm,
    onDismissDraft: (ref: DraftRef, draft: Draft) => {
      // A dismissed draft must not reappear in the Log form.
      if (parseHandedDraft(peekDraftForForm())?.ref.key === ref.key) clearDraftForForm();
      settleDraft(ref, { dismissed: draft });
    },
  };

  return (
    // Coach is a fixed-height column (#144): the document never scrolls; only the
    // messages area does, and the composer is its last child, not position: fixed.
    // The screen's full height (there is no top bar at any width), with
    // room for the tab bar; while typing on a phone, the visible height
    // above the keyboard.
    <div
      data-testid="coach"
      style={keyboard.height !== null ? { height: `${keyboard.height}px`, paddingBottom: 0 } : undefined}
      className="fixed inset-x-0 top-0 z-10 flex h-dvh flex-col bg-canvas pb-tab-bar"
    >
      <div className="mx-auto flex min-h-0 w-full max-w-content flex-1 flex-col">
      <div className="flex-none px-4 pb-1 sm:px-6">
        <PageHeader
          title="Coach"
          big={false}
          actions={
            convo.items.length > 0 && (
              <Button variant="ghost" onClick={newChat} className="px-3" disabled={sending}>
                <PlusIcon size={18} /> New chat
              </Button>
            )
          }
        />
      </div>

      {/* The only scroll container on Coach; contain keeps a fling from
          scrolling the page behind it. In a new chat it is a column the
          question, the orb and the button fill. */}
      <div
        ref={scrollRef}
        data-testid="messages"
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3 sm:px-6 ${empty ? "flex flex-col" : ""}`}
      >
        {convo.waiting && (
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
        {empty && <CoachHome question={question} active={draft.trim().length > 0} onTalk={focusComposer} />}
        <ol aria-label="Conversation" aria-live="polite" className="space-y-4">
          {convo.items.map((item) => (
            <li key={item.id}>
              <Message item={item} {...handlers} />
            </li>
          ))}
          {sending && (
            <li aria-label="Coach is thinking">
              <Thinking />
            </li>
          )}
        </ol>
      </div>

      <PaperSheet citation={paper} onClose={() => setPaper(null)} />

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
          );
        }}
      />

      {/* The column's last child (#144): on the tab bar normally; while typing on
          a phone the tab bar hides and the column ends at the keyboard, so the
          composer sits right on it. Opaque (#138): nothing shows through. */}
      <div
        data-testid="composer"
        onFocus={keyboard.onFocus}
        onBlur={keyboard.onBlur}
        className={`flex-none px-4 pt-1 sm:px-6 ${
          // Focused with no on-screen keyboard (e.g. a hardware one): the tab bar
          // is hidden, so keep clear of the home indicator.
          keyboard.active && !keyboard.keyboardUp ? "pb-[max(0.75rem,env(safe-area-inset-bottom))]" : "pb-2"
        }`}
      >
        {/* In a new chat two starters, wrapped and centred; in a conversation
            all of them in a row that scrolls sideways. 40 px chips with a 48 px
            hit area (HIT_AREA_Y). */}
        <div
          className={
            empty
              ? "mb-2 flex flex-wrap justify-center gap-2 py-1"
              : "scrollbar-none -mx-4 mb-1 flex gap-2 overflow-x-auto px-4 py-1 sm:-mx-6 sm:px-6"
          }
          role="group"
          aria-label="Quick replies"
        >
          {(empty ? QUICK_REPLIES.slice(0, 2) : QUICK_REPLIES).map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => quickReply(q)}
              disabled={sending}
              className={`${HIT_AREA_Y} min-h-10 shrink-0 rounded-md border border-line bg-elevated px-3 text-sm font-medium whitespace-nowrap text-ink disabled:opacity-40`}
            >
              {q.label}
            </button>
          ))}
        </div>
        {/* One glass bar, 56 px, with the send button inside it. */}
        <form
          onSubmit={onSubmit}
          className="glass flex min-h-14 items-end gap-2 rounded-lg py-1 pr-1 pl-4 focus-within:border-accent"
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
            placeholder="Ran 10 km in 50 min, effort 6"
            className="field-sizing-content max-h-36 min-h-12 flex-1 resize-none bg-transparent py-3 text-base placeholder:text-ink-muted focus:outline-none focus-visible:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Send"
            className="grid size-12 shrink-0 place-items-center rounded-md bg-accent text-on-accent transition disabled:opacity-35"
          >
            <SendIcon size={20} />
          </button>
        </form>
      </div>
      </div>
    </div>
  );
}

/** A new chat (redesign 2026-11-30, Coach.dc.html, polished): one specific
 *  question, the orb with its mic, and "Talk to your coach". No greeting. The
 *  orb takes the room left between the question and the button, 160–260 px,
 *  so it is always whole above the composer. There is no voice yet: the mic
 *  and the button focus the message field (the keyboard's own dictation still
 *  works), and nothing pretends to listen. */
function CoachHome({ question, active, onTalk }: { question: string; active: boolean; onTalk: () => void }) {
  const reduced = usePrefersReducedMotion();
  const areaRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(220);

  useEffect(() => {
    const el = areaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize(orbSize(entry.contentRect.height, entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section aria-labelledby="coach-question" className="flex min-h-0 flex-1 flex-col items-center pt-2 text-center">
      <h2 id="coach-question" className="max-w-[18ch] text-[1.75rem] leading-[1.15] font-extrabold tracking-tight text-balance">
        {question}
      </h2>
      <div ref={areaRef} data-testid="orb-area" className="flex min-h-40 w-full flex-1 items-center justify-center py-3">
        <div className="relative grid place-items-center" style={{ width: size, height: size }}>
          <CoachOrb size={size} active={active} reducedMotion={reduced} />
          <button
            type="button"
            onClick={onTalk}
            aria-label="Write or dictate to your coach"
            title="Write or dictate to your coach"
            className="absolute top-1/2 left-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md border border-line bg-elevated text-ink"
          >
            <MicIcon size={24} />
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={onTalk}
        className="mb-1 inline-flex min-h-12 items-center rounded-md bg-accent px-6 text-base font-bold text-on-accent"
      >
        Talk to your coach
      </button>
    </section>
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
        aria-controls="waiting-proposals"
        className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-md border border-line bg-elevated py-1 pr-4 pl-2 text-meta text-ink"
      >
        {pending.length > 0 && (
          <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-accent text-xs font-bold text-on-accent">
            {pending.length}
          </span>
        )}
        <span className="truncate">{pending.length ? pendingLabel(pending[0]) : "Hide reviewed changes"}</span>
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
  onRuleDecided,
  onRuleNotNow,
  onReviewDraft,
  onDismissDraft,
}: {
  item: Item;
  onCite: (c: Citation) => void;
  onRetry: (text: string) => void;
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
  onRuleDecided: (ref: DraftRef, p: RuleProposal, decision: RuleDecision) => void;
  onRuleNotNow: (ref: DraftRef) => void;
  onReviewDraft: (ref: DraftRef, d: Draft) => void;
  onDismissDraft: (ref: DraftRef, d: Draft) => void;
}) {
  if (item.role === "user") {
    return (
      <div className="flex justify-end">
        <p {...SENSITIVE} className="max-w-[85%] rounded-lg rounded-br-sm bg-sunken px-4 py-3 whitespace-pre-wrap">
          <span className="sr-only">You: </span>
          {item.text}
        </p>
      </div>
    );
  }
  if (item.role === "error" && item.limit) {
    return <LimitNotice limit={item.limit} message={item.retry} />;
  }
  if (item.role === "error") {
    return (
      <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft p-4 text-sm">
        <p className="font-bold text-danger">
          {item.offline ? "Can't reach the backend" : "That didn't go through"}
        </p>
        <p className="mt-1 text-ink-muted">
          {item.offline ? <OfflineHint /> : item.text}
        </p>
        <p {...SENSITIVE} className="mt-2 truncate text-ink">&ldquo;{item.retry}&rdquo;</p>
        <Button className="mt-3 -ml-1" onClick={() => onRetry(item.retry)} disabled={disabled}>
          Send again
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {item.logged.map((s) => (
        <LoggedSessionCard
          key={s.id}
          session={s}
          edited={s.edited}
          undone={s.undone}
          onEdit={() => onEdit(s)}
          onUndone={() => onUndone(s)}
          onLinkChange={(change, link) => onLinkChange(s, change, link)}
        />
      ))}
      {item.drafts
        ?.filter((d) => d.status === "open")
        .map(({ key, draft }) => {
          const ref = { itemId: item.id, key };
          return (
            <DraftCard
              key={key}
              draft={draft}
              onSave={() => onSaveDraft(ref, draft)}
              onReview={() => onReviewDraft(ref, draft)}
              onDismiss={() => onDismissDraft(ref, draft)}
            />
          );
        })}
      {item.profileUpdates?.map(({ key, update, status }) => {
        const ref = { itemId: item.id, key };
        return (
          <ProfileUpdateCard
            key={key}
            update={update}
            status={status}
            onSave={() => onSaveProfileUpdate(ref, update)}
            onDismiss={() => onDismissProfileUpdate(ref, update)}
          />
        );
      })}
      {item.ruleProposals?.map(({ key, proposal, closed }) =>
        closed ? (
          <p key={key} className="min-w-0 text-sm text-ink-muted">
            {proposal.code} source left for later.{" "}
            <Link href="/you/rules" className="inline-flex min-h-11 items-center font-bold text-accent underline-offset-2 hover:underline">
              Plan rules
            </Link>
          </p>
        ) : (
          <RuleProposalCard
            key={key}
            proposal={proposal}
            inChat
            onNotNow={() => onRuleNotNow({ itemId: item.id, key })}
            onDecided={(updated, decision) => onRuleDecided({ itemId: item.id, key }, updated, decision)}
          />
        ),
      )}
      {item.proposals?.map(({ key, proposal, status }) => {
        const ref = { itemId: item.id, key };
        return (
          <PlanProposalCard
            key={key}
            proposal={proposal}
            status={status}
            onAccept={() => onAcceptProposal(ref, proposal)}
            onDismiss={() => onDismissProposal(ref, proposal)}
            onView={() => handProposalToPreview(ref, proposal)}
            onCite={onCite}
          />
        );
      })}
      {item.changes?.map(({ key, proposal, status, applied }) => {
        const ref = { itemId: item.id, key };
        return (
          <PlanChangeCard
            key={key}
            proposal={proposal}
            status={status}
            applied={applied}
            onAccept={(indexes) => onAcceptChange(ref, proposal, indexes)}
            onDismiss={() => onDismissChange(ref, proposal)}
            onCite={onCite}
          />
        );
      })}
      {/* A waiting proposal carried over from an earlier chat has no text of its own. */}
      {item.text && (
        <div {...SENSITIVE} className="max-w-[92%] leading-relaxed">
          <span className="sr-only">Coach: </span>
          <Markdown
            text={item.text}
            cite={(id) => <CitationChip citation={chipFor(id, item.citations)} onOpen={onCite} />}
          />
        </div>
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
    <div role="status" className="rounded-lg border border-line bg-surface p-4 text-sm">
      <p className="font-bold">{title}</p>
      <p className="mt-1 text-ink-muted">{text}</p>
      <p {...SENSITIVE} className="mt-2 truncate text-ink">&ldquo;{message}&rdquo;</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link
          href="/log"
          className="inline-flex min-h-11 items-center justify-center rounded-md border border-control px-5 text-sm font-bold text-ink transition hover:bg-sunken"
        >
          Log a session
        </Link>
        {limit.limit === "global_month" && limit.support_url && (
          <a
            href={limit.support_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-5 text-sm font-bold text-on-accent transition hover:opacity-90"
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
    <p className="flex h-8 items-center text-sm text-ink-muted" aria-hidden="true">
      Writing a reply
    </p>
  );
}
