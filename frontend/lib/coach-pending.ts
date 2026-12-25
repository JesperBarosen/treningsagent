// Proposals from the coach that wait for the user's tap (#119, #131): a new
// plan, or changes to the current one. They live in the saved Coach chat
// (lib/chat-storage.ts), in its messages or, after "New chat", in its
// `waiting` list, so the Coach chip ("Change waiting: …") and the Today screen
// can say one is waiting. Nothing here calls the backend: only Accept stores.

import type { PlanChangeProposal, PlanProposal } from "./api";
import { plainRules } from "./rule-words";

export type Pending = { kind: "change" | "plan"; text: string };

type Settable<T> = { status: string; proposal: T };
type AgentLike = {
  role?: unknown;
  proposals?: Settable<PlanProposal>[];
  changes?: Settable<PlanChangeProposal>[];
};

/** "Move intervals to Friday", or "Move intervals to Friday (+2 more)". */
function changeText(p: PlanChangeProposal): string {
  const [first, ...rest] = p.changes ?? [];
  const text = plainRules(first?.description ?? p.reason);
  return rest.length ? `${text} (+${rest.length} more)` : text;
}

/** The open proposals in a list of chat items, oldest first. */
export function pendingIn(items: unknown): Pending[] {
  if (!Array.isArray(items)) return [];
  const out: Pending[] = [];
  for (const raw of items as AgentLike[]) {
    if (!raw || raw.role !== "agent") continue;
    for (const p of raw.proposals ?? []) {
      if (p.status === "open" && p.proposal?.plan) out.push({ kind: "plan", text: p.proposal.plan.name });
    }
    for (const c of raw.changes ?? []) {
      if (c.status === "open" && c.proposal) out.push({ kind: "change", text: changeText(c.proposal) });
    }
  }
  return out;
}

/** Every open proposal in a saved chat: the waiting list first, then the messages. */
export function pendingFromChat(saved: unknown): Pending[] {
  if (!saved || typeof saved !== "object") return [];
  const chat = saved as { items?: unknown; waiting?: unknown };
  return [...pendingIn(chat.waiting), ...pendingIn(chat.items)];
}

/** The chip's words for the first pending proposal: "Change waiting: move intervals to Friday". */
export function pendingLabel(p: Pending): string {
  const text = p.text.charAt(0).toLowerCase() + p.text.slice(1);
  return p.kind === "plan" ? `Plan waiting: ${p.text}` : `Change waiting: ${text}`;
}

/** Whether an agent item still has a proposal to decide on. */
export function hasOpenProposal(item: AgentLike): boolean {
  return pendingIn([item]).length > 0;
}
