// Typed client for the FastAPI backend in backend/. Numbers such as load and
// pace come from the backend's tool functions; the frontend only formats them.

import { isDemo } from "./demo/mode";
import { LIMITS, limitMessage, type LimitBody } from "./limits";
import { endSession } from "./end-session";
import { IS_APP } from "./is-app";
import { reportNoAnswer } from "./report";
import { dropAfterFoundWrite, readAndKeep, writeAndDrop } from "./saved-reads";
import { accessToken } from "./supabase/client";
import { hasSession } from "./supabase/session-cookie";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(
  /\/$/,
  "",
);

/** "My gym"'s colours, easiest first: the scale everyone had before gyms (#98),
 *  and the fallback when the gyms haven't loaded. Each has a --color-grade-* token. */
export const GRADES = ["yellow", "green", "blue", "purple", "red", "black", "white"] as const;
export type LegacyGrade = (typeof GRADES)[number];
/** A grade as the user knows it: a gym colour ("blue"), "V4" or "6B+". */
export type Grade = string;
export type GradeSystem = "gym" | "v" | "font";
/** The built-in sports, in the fixed chart order (#100 adds strength and other). */
export const SPORTS = ["running", "climbing", "strength", "other"] as const;
export type Sport = (typeof SPORTS)[number];

/** V and Font grades, easiest first (backend grades.py). */
export const V_GRADES = ["VB", ...Array.from({ length: 18 }, (_, i) => `V${i}`)];
export const FONT_GRADES = [
  "4", "4+", "5", "5+", "6A", "6A+", "6B", "6B+", "6C", "6C+", "7A", "7A+",
  "7B", "7B+", "7C", "7C+", "8A", "8A+", "8B", "8B+", "8C", "8C+", "9A",
];

export type Climb = {
  grade: Grade;
  /** The colour's place in its gym (1 = easiest); null for V and Font. */
  grade_ordinal?: number | null;
  sent: boolean;
  style: "boulder" | "kilter" | "rope";
  attempts?: number | null;
  notes?: string | null;
  /** Absent on rows from before #98: a "My gym" colour. */
  grade_system?: GradeSystem;
  gym_id?: number | null;
  gym_grade_id?: number | null;
  /** The gym's name and the colour's swatch, as history returns them. */
  gym?: string;
  colour?: string;
};

// --- Session templates (#100, #101) -------------------------------------------------

export const FIELD_TYPES = ["number", "select", "boolean", "text", "sets", "climbs", "exercises"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export type SelectOption = { value: string; label: string; archived?: boolean };
export type ExtraColumn = { key: string; label: string; unit?: string; min?: number; max?: number; decimals?: number };

/** One field of a template's schema (docs/custom-log-forms.md 3.2). */
export type TemplateField = {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  help?: string;
  archived?: boolean;
  // number: one unit, or 1 to 4 measures with their own unit (#111)
  unit?: string;
  min?: number;
  max?: number;
  decimals?: number;
  measures?: Measure[];
  // select, and exercises (the user's exercise list)
  options?: SelectOption[];
  multiple?: boolean;
  // text
  max_length?: number;
  // sets
  reps_unit?: "reps" | "s";
  load_unit?: "kg" | "lb" | null;
  load_signed?: boolean;
  extras?: ExtraColumn[];
  // climbs
  default_style?: "boulder" | "kilter" | "rope";
  // exercises (also load_unit)
  rpe?: boolean;
};

/** One measure of a number field (#111): its name or unit ("kg", "reps", "s") and decimals. */
export type Measure = { key: string; label: string; decimals?: number };
/** A measures field's value: one number per measure that was filled in. */
export type MeasureValues = Record<string, number>;
/** The measure a plain number belongs to: a field made before measures keeps its old unit under this key. */
export const PLAIN_MEASURE = "value";

export type SetRow = { sets: number; reps: number; load?: number } & Record<string, number | undefined>;
/** One ticked set in the workout screen; a working set has no kind. */
export type SetKind = "warmup" | "drop" | "failure";
export type WorkoutSet = { reps: number; load?: number; rpe?: number; kind?: SetKind };
/** An exercises field's value: the exercises done, in order, each with its sets. */
export type ExerciseEntry = { exercise: string; sets: WorkoutSet[] };
export type TemplateValue = number | string | boolean | string[] | SetRow[] | MeasureValues | ExerciseEntry[];
export type TemplateValues = Record<string, TemplateValue>;
export type DescribedValue = {
  key: string;
  label: string;
  type: FieldType;
  value: TemplateValue;
  text: string;
  /** A number field with measures: the value is one number per measure. */
  measures?: Pick<Measure, "key" | "label">[];
};

export type Template = {
  id: number;
  name: string;
  sport: Sport;
  core_fields: ("distance_km" | "elevation_m")[];
  fields: TemplateField[];
  position: number;
  archived: boolean;
};

export type TemplateInput = Pick<Template, "name" | "sport" | "core_fields"> & {
  fields: (Omit<TemplateField, "key"> & { key?: string })[];
};

export function getTemplates(signal?: AbortSignal): Promise<{ templates: Template[]; starters: { name: string; sport: Sport }[] }> {
  return request("/templates", { signal });
}

export function createTemplate(input: TemplateInput): Promise<Template> {
  return request("/templates", { method: "POST", body: JSON.stringify(input) });
}

export function addStarters(names: string[]): Promise<Template[]> {
  return request("/templates/starters", { method: "POST", body: JSON.stringify({ names }) });
}

export function updateTemplate(
  id: number,
  change: Partial<TemplateInput> & { archived?: boolean; position?: number },
): Promise<Template> {
  return request(`/templates/${id}`, { method: "PATCH", body: JSON.stringify(change) });
}

export function deleteTemplate(id: number): Promise<void> {
  return request(`/templates/${id}`, { method: "DELETE" });
}

// --- Exercise library ---------------------------------------------------------------
// An exercise is made once and linked to log forms; an Exercises field lists it
// with the value `ex_<id>`, so its history follows it from form to form.

export type Exercise = {
  id: number;
  /** The option value in a log form and in logged sets, e.g. "ex_12". */
  value: string;
  name: string;
  archived: boolean;
  /** The live log forms it is linked to. */
  template_ids: number[];
};

export function getExercises(signal?: AbortSignal): Promise<{ exercises: Exercise[] }> {
  return request("/exercises", { signal });
}

export function createExercise(input: { name: string; template_ids?: number[] }): Promise<Exercise> {
  return request("/exercises", { method: "POST", body: JSON.stringify(input) });
}

export function updateExercise(
  id: number,
  change: { name?: string; archived?: boolean; template_ids?: number[] },
): Promise<Exercise> {
  return request(`/exercises/${id}`, { method: "PATCH", body: JSON.stringify(change) });
}

// --- Gyms (#98, #99) --------------------------------------------------------------

export type GymColour = {
  id: number | null;
  name: string;
  colour: string; // a palette hex value
  /** [lowest, highest] in the gym's range_system, e.g. ["V1", "V3"]. */
  range: [string, string] | null;
  range_text?: string | null;
  archived: boolean;
};

export type Gym = {
  id: number;
  name: string;
  range_system: "v" | "font";
  archived: boolean;
  colours: GymColour[];
};

/** The swatches a gym colour may use (backend grades.PALETTE): the screen-safe grade colours. */
export const PALETTE: { name: LegacyGrade; hex: string }[] = [
  { name: "yellow", hex: "#f2c230" },
  { name: "green", hex: "#3fae5f" },
  { name: "blue", hex: "#2f6fd6" },
  { name: "purple", hex: "#9440b8" },
  { name: "red", hex: "#c0302f" },
  { name: "black", hex: "#1a1a1a" },
  { name: "white", hex: "#ffffff" },
];

export type GymInput = {
  name: string;
  range_system: "v" | "font";
  colours: Omit<GymColour, "range_text">[];
};

export function getGyms(signal?: AbortSignal): Promise<{ gyms: Gym[]; last_gym_id: number | null }> {
  return request("/gyms", { signal });
}

export function createGym(input: GymInput): Promise<Gym> {
  return request("/gyms", { method: "POST", body: JSON.stringify(input) });
}

/** PATCH /gyms/{id}: `colours`, when sent, is the whole new list. */
export function updateGym(id: number, change: Partial<GymInput> & { archived?: boolean }): Promise<Gym> {
  return request(`/gyms/${id}`, { method: "PATCH", body: JSON.stringify(change) });
}

export function deleteGym(id: number): Promise<void> {
  return request(`/gyms/${id}`, { method: "DELETE" });
}

/** Context tags (N6), in the backend's order (tools.TAGS). Optional, one tap each. */
export const TAGS = ["slept_badly", "sore", "tired", "felt_strong", "hot", "stressed"] as const;
export type Tag = (typeof TAGS)[number];
export const TAG_LABELS: Record<Tag, string> = {
  slept_badly: "Slept badly",
  sore: "Sore",
  tired: "Tired",
  felt_strong: "Felt strong",
  hot: "Hot",
  stressed: "Stressed",
};

/** A session as GET /sessions (get_history) or log_session returns it. */
export type Session = {
  id: number;
  sport: Sport;
  date: string; // YYYY-MM-DD
  duration_min: number;
  effort: number;
  notes?: string | null;
  distance_km?: number | null;
  elevation_m?: number | null;
  climbs?: Climb[];
  /** Context tags (N6); absent before the tags migration. */
  tags?: Tag[];
  /** A session template (#100): its id, name and values, and the values described. */
  template_id?: number | null;
  template?: string;
  custom_values?: TemplateValues;
  fields?: DescribedValue[];
  /** After logging (#117): the planned session it counted for, or the ones to ask about. */
  plan_link?: PlanLink;
  // Derived by the backend (get_history only).
  load?: number;
  pace_min_per_km?: number;
  climbs_sent?: number;
  hardest_sent_grade?: Grade;
};

/** A session the agent understood but didn't store (draft_session, N4): the
 *  user saves it with one tap or reviews it in the Log form. No id yet. */
export type Draft = Omit<Session, "id" | "load" | "pace_min_per_km" | "climbs_sent" | "hardest_sent_grade"> & {
  draft: true;
};

export type ChatResponse = {
  reply: string;
  history: unknown[];
  conversation_id: string;
  logged_sessions: Session[];
  drafts?: Draft[];
  /** Plans the coach proposed this turn (#119): never stored until Accept (Q5). */
  proposals?: PlanProposal[];
  /** Changes to the current plan the coach proposed this turn (#131): applied only on Accept. */
  change_proposals?: PlanChangeProposal[];
  /** Profile changes the coach proposed this turn (#137): stored only on Save. */
  profile_updates?: ProfileUpdate[];
  /** The claims the reply cites as [[claim id]] markers (#170), once each in order. */
  citations?: Citation[];
  /** Sources for plan rules the coach proposed this turn: waiting, used only after Approve. */
  rule_proposals?: RuleProposal[];
  /** Notes the coach suggested this turn: stored only on Save. */
  note_proposals?: NoteProposal[];
  /** #220. False: the answer is here but the chat could not be stored; send
   *  `history` again with the next message. */
  saved?: boolean;
  /** The server has this chat; send it back as `stored`. */
  stored?: boolean;
  /** The log holds something the client doesn't: fetch the chat again. */
  reload?: boolean;
  /** This reply's place in the log, which a tap on its cards names. */
  seq?: number | null;
  /** When the user last wrote in this chat (server time, compared as text). */
  updated_at?: string | null;
};

// --- Stored chats (#220, backend/conversations.py) ----------------------------------------

export type CardType =
  | "logged_sessions"
  | "drafts"
  | "proposals"
  | "change_proposals"
  | "profile_updates"
  | "rule_proposals"
  | "note_proposals";

/** What the user did with a card, as the server holds it. A card with no entry
 *  is open. "closed": settled in a chat from before this change, not known how. */
export type CardState = { type: CardType; index: number; status: string; data: unknown };

export type StoredItem =
  | { seq: number; kind: "user"; text: string }
  | ({ seq: number; kind: "agent"; cards: CardState[] } & Pick<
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
    >);

export type StoredChat = {
  conversation_id: string;
  updated_at: string | null;
  history: unknown[];
  items: StoredItem[];
};

/** A tap on a card: the note the coach reads and, for a card in that chat, its new state. */
export type CardEvent = {
  note: string;
  card?: { type: CardType; seq: number; index: number };
  status?: string;
  data?: object;
};

export function getLatestConversation(signal?: AbortSignal): Promise<StoredChat | null> {
  return request("/conversations/latest", { signal });
}

/** A chat in the list of past chats. The title is the start of the user's first message. */
export type PastChat = { conversation_id: string; title: string; updated_at: string };

/** As many past chats as the server lists (LISTED_CHATS in backend/conversations.py). */
export const PAST_CHATS_MAX = 50;

/** The user's chats, the one written in last first. */
export function getConversations(signal?: AbortSignal): Promise<PastChat[]> {
  return request("/conversations", { signal });
}

export function getConversation(id: string): Promise<StoredChat> {
  return request(`/conversations/${encodeURIComponent(id)}`);
}

export function postCardEvent(id: string, event: CardEvent): Promise<{ seq: number }> {
  return request(`/conversations/${encodeURIComponent(id)}/events`, { method: "POST", body: JSON.stringify(event) });
}

export function deleteConversation(id: string): Promise<void> {
  return request(`/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function deleteConversations(): Promise<void> {
  return request("/conversations", { method: "DELETE" });
}

// --- Research (#170, #171) -----------------------------------------------------------------

export type Evidence = "strong" | "moderate" | "weak";

/** One cited claim: what a chip needs. A live paper (#173), found in PubMed
 *  just now and not reviewed by us, has an id like "pmid:12345678", no
 *  evidence grade of ours, and carries what its sheet shows instead. */
export type Citation = {
  claim_id: string;
  cite: string;
  paper_key: string;
  evidence: Evidence | null;
  live?: boolean;
  /** A live paper the user approved as a plan rule's source. */
  approved?: boolean;
  title?: string | null;
  journal?: string | null;
  year?: number | null;
  publication_type?: string | null;
  /** Graded automatically from the study type alone. */
  grade?: LiveGrade | null;
  link?: string | null;
};

export type LiveGrade = "review" | "single trial" | "weak";

/** A claim and its paper, for the paper sheet (GET /research/claims/{id}). */
export type PaperSheetData = {
  claim_id: string;
  claim: string;
  claim_evidence: Evidence;
  paper_key: string;
  cite: string;
  title: string;
  authors: string[];
  year: number;
  journal: string;
  study_type: string;
  sample_size: number | null;
  population: string | null;
  evidence: Evidence;
  evidence_reason: string;
  summary: string;
  limits: string;
  /** PubMed, else the DOI, else the paper's own page. */
  link: string;
};

export function getResearchClaim(claimId: string, signal?: AbortSignal): Promise<PaperSheetData> {
  return request(`/research/claims/${encodeURIComponent(claimId)}`, { signal });
}

/** "Suggest for the library" on a live paper: it waits for review (#173). */
export function suggestPaper(pmid: string, title: string): Promise<{ suggested: boolean }> {
  return request("/research/suggestions", { method: "POST", body: JSON.stringify({ pmid, title }) });
}

/** A rule's source the user approved, as its chip and sheet show it. */
export type RuleLiveSource = {
  id: string;
  cite: string;
  title: string;
  journal: string | null;
  year: number | null;
  grade: LiveGrade;
  link: string;
  quote: string;
  approved?: boolean;
};

/** The plan rules that have a source: their words and the claims behind them.
 *  `live`: papers the user approved as the rule's source (Plan rules). */
export type RuleSources = Record<string, { text: string; sources: string[]; live?: RuleLiveSource[] }>;

/** A paper the coach proposed as a plan rule's source (Plan rules). */
export type RuleProposal = {
  id: number;
  rule: string;
  code: string;
  value: number;
  status: "pending" | "approved" | "rejected" | "replaced";
  /** The rule's words with this value. */
  text: string;
  default_value: number | null;
  /** The rule's words now, or null when it has no number yet. */
  default_text: string | null;
  /** Digits only, without "pmid:". */
  pmid: string;
  cite: string;
  title: string;
  journal: string | null;
  year: number | null;
  grade: "review" | "single trial";
  link: string;
  /** The abstract's sentence that gives the number, word for word. */
  quote: string;
  /** Where the number sits in `quote`: UTF-16 offsets for `quote.slice(start, end)`.
   *  The piece the coach named (a whole range, "40 to 60%"), else the first place with the number.
   *  Null when the quote doesn't hold it (an old row): show the quote unmarked. */
  quote_match?: { start: number; end: number } | null;
  /** The value as the quote words it, e.g. "45% cut". Null for a rule the app no longer has. */
  quote_value?: string | null;
  /** The coach's reason. */
  reason: string;
  created_at: string | null;
  decided_at: string | null;
  /** From GET /rule-proposals only. False on an approved row whose number is
   *  outside the allowed range now: the rule keeps its default. */
  in_use?: boolean;
};

export type RuleDecision = "approve" | "reject" | "stop";

export function getRuleProposals(
  signal?: AbortSignal,
): Promise<{ pending: RuleProposal[]; approved: RuleProposal[]; decided: RuleProposal[] }> {
  return request("/rule-proposals", { signal });
}

export function decideRuleProposal(id: number, decision: RuleDecision): Promise<RuleProposal> {
  return request(`/rule-proposals/${id}/${decision}`, { method: "POST" });
}

export function getResearchRules(signal?: AbortSignal): Promise<{ rules: RuleSources }> {
  return request("/research/rules", { signal });
}

// --- Training profile (#137) -------------------------------------------------------------

export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type Injury = { body_part: string; pain: number | null; note: string | null };

/** What the user tells the app about themselves; every field optional. */
export type TrainingProfile = {
  longest_run_km: number | null;
  weekly_run_km: number | null;
  climbing_level: string | null;
  injuries: Injury[];
  sessions_per_week: number | null;
  preferred_days: Weekday[];
  other_sports: string | null;
  /** Ambition and goals. */
  goals_note: string | null;
  /** Years of regular training, for each sport that has a number. */
  years_training: Partial<Record<Sport, number>> | null;
  equipment: string | null;
  /** The most minutes for one session: the coach's plans stay within it. */
  session_max_min: number | null;
  /** Practical limits: times, places, work. Not injuries. */
  limits_note: string | null;
  /** The first-login step: null until shown, then done or skipped. */
  onboarding: "done" | "skipped" | null;
};

export type ProfileChanges = Partial<Omit<TrainingProfile, "onboarding">> & { onboarding?: "done" | "skipped" };

/** propose_profile_update's result: shown with Save and Dismiss, stored only on Save. */
export type ProfileUpdate = {
  profile_update: true;
  stored: false;
  changes: ProfileChanges;
  before: ProfileChanges;
};

export function getProfile(signal?: AbortSignal): Promise<TrainingProfile> {
  return request("/profile", { signal });
}

export function saveProfile(changes: ProfileChanges): Promise<TrainingProfile> {
  return request("/profile", { method: "PATCH", body: JSON.stringify(changes) });
}

// --- Training plans (#116, #118, #119) -------------------------------------------------

export type WeekKind = "build" | "deload" | "taper" | "test";
export type WeekMeta = { index: number; kind: WeekKind; note: string | null };

/** A planned session's target: every part optional (docs/training-plans.md 3). */
export type RunType = "easy" | "long" | "strides" | "intervals" | "tempo" | "recovery";

export type PlanTarget = {
  duration_min?: number;
  effort?: number;
  distance_km?: number;
  /** Running only (#135). */
  session_type?: RunType;
  /** The concrete content, e.g. "6 x 800 m at 10 km pace, 90 s jog rest" (#135). */
  workout?: string;
  grades?: { system: GradeSystem; grade: string; count: number; gym_id?: number }[];
  values?: TemplateValues;
};

/** Derived by the backend when read; nothing judgemental is stored (Q7). */
export type PlannedState = "done" | "today" | "upcoming" | "not_done" | "skipped" | "paused";

export type PlannedSession = {
  id: number | null;
  plan_id: number | null;
  date: string;
  slot: number;
  sport: Sport;
  template_id: number | null;
  title: string;
  target: PlanTarget;
  status: "planned" | "skipped";
  skip_reason: string | null;
  session_id: number | null;
  week: number | null;
  planned_load: number | null;
  state?: PlannedState;
  /** The notes and research behind it, when an accepted proposal had any. */
  why?: SessionWhy;
  /** The logged session that did it, when done. */
  done?: { id: number; date: string; duration_min: number; effort: number; distance_km: number | null } | null;
};

/** How a logged session was matched to the plan (#117, Q6 option A): linked
 *  (`auto` when the server found the single same-day match, so the app offers
 *  Undo), or candidates to ask about. Empty when nothing planned matches. */
export type PlanLink = { linked?: PlannedSession; auto?: boolean; candidates?: PlannedSession[] };

/** Count a logged session as a planned one: "Yes" to "Was this Thursday's Easy run?". */
export function linkPlanned(plannedId: number, sessionId: number): Promise<PlannedSession> {
  return request(`/planned-sessions/${plannedId}/link`, { method: "POST", body: JSON.stringify({ session_id: sessionId }) });
}

/** Undo a link: the planned session is open again, the logged one stays. */
export function unlinkPlanned(plannedId: number): Promise<PlannedSession> {
  return request(`/planned-sessions/${plannedId}/link`, { method: "DELETE" });
}

/** "Why this session?" beyond the rules (docs/coach-memory.md). */
export type SessionWhy = {
  notes: Pick<Note, "id" | "text" | "observed_on">[];
  claims: Citation[];
};

export type PlanWeek = { index: number; kind: WeekKind; week_start: string; sessions: number; planned_load: number };

export type PlanStatus = "active" | "paused" | "finished" | "left";

export type Plan = {
  id: number;
  name: string;
  goal_id: number | null;
  start_date: string;
  end_date: string;
  weeks: number;
  week_meta: WeekMeta[];
  status: PlanStatus;
  ended_on: string | null;
  rationale: string | null;
  source: "coach" | "user";
  sessions: PlannedSession[];
  weekly: PlanWeek[];
  /** Null or left out on a plan at the default (and before the column exists). */
  load_choice?: LoadChoice | null;
  /** After weeks with little running: the next week is longer than that allows. `text` is the server's. */
  load_now?: { week: number; text: string } | null;
  today?: string;
  current_week?: number | null;
};

/** What Accept sends back to POST /plans. */
export type PlanInput = {
  name: string;
  start_date: string;
  weeks: number;
  goal_id: number | null;
  week_meta: WeekMeta[];
  rationale: string | null;
  source: "coach" | "user";
  sessions: Pick<PlannedSession, "date" | "sport" | "template_id" | "title" | "target">[];
  /** What the coach knew when it proposed the plan: the server checks the load rules again with it. Passed on unread. */
  context?: Record<string, unknown>;
};

/** Weeks above the cautious weekly increase, because the user asked to build faster. `text` is the server's. */
export type LoadAdvice = {
  weeks: { week: number; from_km: number; km: number; pct: number; cautious_km: number }[];
  default_pct: number;
  limit_pct: number;
  max_pct: number;
  text: string;
};

/** Why the weekly increase stays at the default whatever the user asks. `text` is the server's. */
export type LoadLimit = { pct: number; reason: "profile" | "break" | "pain"; text: string };

/** What is stored with a plan that builds faster than the default. */
export type LoadChoice = {
  choice: "faster" | "own";
  max_pct: number;
  default_pct: number;
  limit_pct: number;
  chosen_on: string;
};

/** propose_program's result: shown as a card, stored only on Accept. */
export type PlanProposal = {
  proposal: true;
  stored: false;
  plan: Omit<Plan, "id" | "status" | "ended_on"> & { id: null; status: "proposed"; weekly_running_km?: number[] };
  accept: PlanInput;
  goal: Goal | null;
  rules_applied: string[];
  /** What the coach asked first (#135): frequency, days, pain, and the user's own words. */
  context?: { sessions_per_week: number; available_days: string[]; injury_or_pain: string; user_said: string[] };
  /** The library claims behind each sourced rule, by rule code (#170). */
  rule_sources?: Record<string, string[]>;
  /** Papers the user approved as rule sources, by "pmid:N" (Plan rules). */
  rule_live?: Record<string, RuleLiveSource>;
  /** Per week: runs, quality sessions and the easy share of running km (L8, needs source). */
  intensity?: { week: number; runs: number; quality_sessions: number; easy_share: number | null }[];
  /** Why week 1's long run is much shorter than the user's longest, in plain words. Null on a normal plan. */
  short_start?: string | null;
  /** Both null on a normal plan, and left out in old saved chats. */
  load_advice?: LoadAdvice | null;
  load_limit?: LoadLimit | null;
};

export type PlanChangeType = "move" | "remove" | "add" | "edit" | "lighter" | "shift";

/** One change as the server normalised it; sent back as is on Accept. */
export type PlanChange = { type: PlanChangeType } & Record<string, unknown>;

/** propose_plan_change's result (#131, mockup 4): only the changes, each with a
 *  one-line description. Nothing is applied until Accept (all of them) or
 *  Review (the ones the user ticks). */
export type PlanChangeProposal = {
  change_proposal: true;
  stored: false;
  plan: { id: number; name: string; start_date: string; weeks: number; end_date: string };
  version: string;
  /** The coach's one calm line. */
  reason: string;
  changes: { index: number; type: PlanChangeType; label: string; description: string }[];
  warnings: string[];
  /** Only for the steps this change makes steeper. */
  load_advice?: LoadAdvice | null;
  /** Only when the user asked to build faster and the limit stays. */
  load_limit?: LoadLimit | null;
  /** The library claims behind each sourced rule, by rule code (#170). */
  rule_sources?: Record<string, string[]>;
  /** Papers the user approved as rule sources, by "pmid:N" (Plan rules). */
  rule_live?: Record<string, RuleLiveSource>;
  accept: { version: string; changes: PlanChange[]; context: Record<string, unknown> };
  /** What the change rests on, and behind it: all missing on old cards. */
  because?: "user_asked" | "pain_or_illness" | "week_too_long" | "one_session" | "pattern" | null;
  pattern?: LogPattern | null;
  note_ids?: number[];
  claims?: Citation[];
};

/** A repeated signal the server counted in the last 28 days: a session that felt
 *  harder or easier than planned, or a context tag. `sport` is null when mixed. */
export type LogPattern = {
  signal: "harder_than_planned" | "easier_than_planned" | Tag;
  sport: Sport | null;
  count: number;
};

/** Apply an accepted change proposal (all its changes or the ones picked) in one
 *  transaction. 409 when the plan changed since the proposal. */
export function applyPlanChange(
  planId: number,
  body: PlanChangeProposal["accept"],
): Promise<{ plan: Plan; applied: string[] }> {
  return request(`/plans/${planId}/changes`, { method: "POST", body: JSON.stringify(body) });
}

export type Plans = {
  current: Plan | null;
  plans: Omit<Plan, "sessions" | "weekly">[];
  /** This user may import a plan of their own (left out by an older server). */
  can_import?: boolean;
  /** The current plan was imported in the last 7 days, and what taking it back does. */
  undo?: PlanUndo | null;
};
export type PlanUndo = { plan_id: number; until: string; previous: { id: number; name: string; status: "active" | "paused" } | null };

export function getPlans(signal?: AbortSignal): Promise<Plans> {
  return request("/plans", { signal });
}

// --- A pasted plan ------------------------------------------------------------------
// backend/plan_import.py and plan_reading.py say what each part means.

/** A part of the text: a line, a cell of a table (with its titles) or a clause. */
export type ReadPiece = { n: number; line: number; text: string; row: number; col: number };
/** `at`: days from the start, null when the text gives no day. `p` and `about` are pieces. */
export type ReadSession = {
  p: number[];
  about: number[];
  at: number | null;
  day: string;
  date: string | null;
  sport: Sport;
  kind: RunType | "race" | null;
  name: string;
  km: number | null;
  min: number | null;
  flags: string[];
};
export type PlanReading = {
  today: string;
  pieces: ReadPiece[];
  start: { date: string | null; p: number[] };
  count: "up" | "down" | "calendar" | "none";
  /** How many weeks the text says it has; 0 when it does not say. */
  said: number;
  weeks: { place: number; number: number; head: number[]; off: { p: number[]; day: string }[]; sessions: ReadSession[] }[];
  /** Every piece that is in no week, with why: "missed" when the reading did not name it. */
  unused: Record<string, string>;
};

/** Takes 5 to 60 seconds. Stores nothing on the server but what it cost. */
export function readPlan(text: string, signal?: AbortSignal): Promise<PlanReading> {
  return request("/plans/read", { method: "POST", body: JSON.stringify({ text }), signal });
}

/** The user's own plan. `replaces`: the current plan, which ends when this one is saved. */
export type ImportInput = PlanInput & { source: "user"; replaces?: number };

export function undoImport(id: number): Promise<{ current: Plan | null }> {
  return request(`/plans/${id}/undo`, { method: "POST" });
}

export function createPlan(input: PlanInput): Promise<Plan> {
  return request("/plans", { method: "POST", body: JSON.stringify(input) });
}

export function changePlan(id: number, change: { status?: "active" | "paused" | "finished"; name?: string }): Promise<Plan> {
  return request(`/plans/${id}`, { method: "PATCH", body: JSON.stringify(change) });
}

export function leavePlan(id: number): Promise<Plan> {
  return request(`/plans/${id}/leave`, { method: "POST" });
}

/** What the Log form or the Save button sends for a draft. */
export function draftInput(d: Draft): SessionInput {
  const input: SessionInput = {
    sport: d.sport,
    date: d.date,
    duration_min: d.duration_min,
    effort: d.effort,
    notes: d.notes ?? null,
  };
  if (d.sport === "running" && d.distance_km) input.distance_km = d.distance_km;
  if (d.sport === "running" && d.elevation_m != null) input.elevation_m = d.elevation_m;
  if (d.sport === "climbing" && d.climbs?.length) {
    input.climbs = d.climbs.map(climbInput);
  }
  if (d.tags?.length) input.tags = d.tags;
  if (d.template_id != null) {
    input.template_id = d.template_id;
    input.values = d.custom_values ?? {};
  }
  return input;
}

// --- What the coach remembers (docs/coach-memory.md) --------------------------------------

export type NoteKind = "preference" | "reaction" | "circumstance" | "research";

export type Note = {
  id: number;
  text: string;
  /** Null: about no sport in particular. */
  sport: Sport | null;
  kind: NoteKind;
  observed_on: string;
  confirmed_on: string;
  /** Not confirmed for a long time: the coach asks before it uses it. */
  old: boolean;
  source: "coach" | "user";
  claim_id: string | null;
};

/** What POST /notes takes. */
export type NoteInput = Pick<Note, "text" | "kind"> &
  Partial<Pick<Note, "sport" | "observed_on" | "claim_id" | "source">>;

/** propose_note's result: a card, stored only on Save. */
export type NoteProposal = {
  note_proposal: true;
  stored: false;
  note: Pick<Note, "text" | "sport" | "kind" | "observed_on" | "claim_id">;
  /** For the coach only: never shown. */
  for_coach?: string;
};

export function getNotes(signal?: AbortSignal): Promise<Note[]> {
  return request("/notes", { signal });
}

export type FeedbackKind = "wrong" | "idea" | "other";

/** To the maintainer. Nothing in the app reads it back. */
export function sendFeedback(kind: FeedbackKind, text: string): Promise<{ id: string }> {
  return request("/feedback", { method: "POST", body: JSON.stringify({ kind, text }) });
}

export function createNote(input: NoteInput): Promise<Note> {
  return request("/notes", { method: "POST", body: JSON.stringify(input) });
}

/** A new text confirms the note too, so send only what changed. */
export function updateNote(id: number, changes: Partial<Pick<Note, "text" | "sport" | "kind">>): Promise<Note> {
  return request(`/notes/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
}

export function confirmNote(id: number): Promise<Note> {
  return request(`/notes/${id}/confirm`, { method: "POST" });
}

export function deleteNote(id: number): Promise<void> {
  return request(`/notes/${id}`, { method: "DELETE" });
}

export class ApiError extends Error {
  constructor(
    message: string,
    /** null when the backend could not be reached at all. */
    readonly status: number | null,
    /** For a lost connection: how long the request was on its way. Short means that
     *  it never left; long means that the backend may still be working on it. */
    readonly waitedMs = 0,
  ) {
    super(message);
  }
}

/** A usage limit stopped the request (#129, #130): `limit` says which, and
 *  lib/limits.ts has the words to show. The coach wasn't called. */
export class LimitError extends ApiError {
  constructor(
    readonly limit: LimitBody,
    status: number,
  ) {
    super(limitMessage(limit).text, status);
  }
}

function asLimit(body: unknown): LimitBody | null {
  const limit = (body as { limit?: unknown } | null)?.limit;
  return typeof limit === "string" && (LIMITS as readonly string[]).includes(limit) ? (body as LimitBody) : null;
}

/** Writes that change nothing the device keeps (lib/saved-reads.ts). */
const APART = /^\/(conversations|research|feedback|plans\/read)\b/;

/** `changed`: from the answer, whether a write changed anything. */
async function request<T>(path: string, init?: RequestInit, changed?: (answer: T) => boolean): Promise<T> {
  // The demo answers from memory: no token, no network. Loaded only there.
  if (isDemo()) return (await import("./demo/backend")).demoRequest<T>(path, init);
  if (!init?.method) return readAndKeep(path, init?.signal, (signal) => send<T>(path, { ...init, signal }));
  if (APART.test(path)) return send(path, init);
  return writeAndDrop(() => send<T>(path, init), (kept) => request(kept), changed);
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await accessToken();
  // Still signed in, but the token has expired and the network gave no new one. Without a
  // token the API answers 401, and that would sign the user out.
  if (!token && hasSession()) throw new ApiError("Can't reach the backend.", null);
  let res: Response;
  const sent = Date.now(); // after the token, which can take a while on its own
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    });
  } catch {
    const waited = Date.now() - sent;
    if (!init?.signal?.aborted) void reportNoAnswer(init?.method ?? "GET", path, API_URL, waited, sent);
    throw new ApiError("Can't reach the backend.", null, waited);
  }
  // The feedback form stays, so that what was written can be copied. The next page asks to sign in.
  if (res.status === 401 && path === "/feedback") throw new ApiError("Your session has ended.", 401);
  if (res.status === 401) {
    // The backend rejected the session. Drop it here too (otherwise /sign-in
    // would send us straight back), then reload on /sign-in so no state survives.
    await endSession("local");
    window.location.replace(`${window.location.origin}/sign-in`);
    throw new ApiError("Your session has ended. Sign in again.", 401);
  }
  if (!res.ok) {
    let detail = `Request failed (${res.status}).`;
    let body: unknown = null;
    try {
      body = await res.json();
      const d = (body as { detail?: unknown })?.detail;
      if (typeof d === "string") detail = d;
    } catch {
      // keep the generic message
    }
    const limit = asLimit(body);
    if (limit?.limit === "closed_beta") {
      // Not invited (#130): no endpoint works, so show the closed-beta page.
      if (IS_APP) await (await import("./app-session")).sessionKept();
      window.location.replace(`${window.location.origin}/closed-beta`);
    }
    if (limit) throw new LimitError(limit, res.status);
    throw new ApiError(detail, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** What the Log form sends. The backend checks it with log_session's rules. */
export type SessionInput = {
  sport: Sport;
  date: string;
  duration_min: number;
  effort: number;
  notes: string | null;
  distance_km?: number;
  /** Running only: elevation gain in whole metres (#84). */
  elevation_m?: number;
  climbs?: ClimbInput[];
  /** Context tags (N6); [] clears a session's tags on edit. */
  tags?: Tag[];
  /** A template (#100) and its values by field key; null on an edit drops the template. */
  template_id?: number | null;
  values?: TemplateValues;
  /** "Log this" on a planned session (#132): saving links the two. */
  planned_id?: number;
};

/** A climb as the Log form sends it. Without gym_id a colour goes to the last gym used. */
export type ClimbInput = Pick<Climb, "grade" | "style" | "sent" | "attempts"> & {
  grade_system?: GradeSystem;
  gym_id?: number | null;
};

/** The fields of a stored or drafted climb that the backend takes back. */
export function climbInput(c: Climb | ClimbInput): ClimbInput {
  const out: ClimbInput = { grade: c.grade, style: c.style, sent: c.sent, attempts: c.attempts ?? null };
  if (c.grade_system) out.grade_system = c.grade_system;
  if (c.gym_id != null) out.gym_id = c.gym_id;
  return out;
}

export function createSession(input: SessionInput): Promise<Session> {
  return request("/sessions", { method: "POST", body: JSON.stringify(input) });
}

/** PATCH /sessions/{id}: `climbs`, when sent, replaces all the session's climbs. */
export function updateSession(id: number, input: Partial<SessionInput>): Promise<Session> {
  return request(`/sessions/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteSession(id: number): Promise<void> {
  return request(`/sessions/${id}`, { method: "DELETE" });
}

export function sendChat(
  message: string,
  history: unknown[],
  conversationId: string | null,
  signal?: AbortSignal,
  autoSave = false,
  /** #220: `stored` from the last answer, and this message's id (the same one
   *  when it is sent again, so it is never stored or paid for twice). */
  turn: { stored?: boolean; messageId?: string } = {},
): Promise<ChatResponse> {
  return request("/chat", {
    method: "POST",
    body: JSON.stringify({
      message,
      // Left out when there is none: an empty list would look like a chat to import.
      history: history.length ? history : undefined,
      conversation_id: conversationId,
      stored: turn.stored ?? false,
      message_id: turn.messageId,
      auto_save: autoSave,
    }),
    signal,
  }, (answer) => turnChanged(answer, history.length));
}

/** The coach's tools that only read or propose. */
export const TOOLS_WITHOUT_A_WRITE = [
  "get_history", "get_training_load", "calculate_progression", "get_goals", "get_tag_patterns", "list_templates",
  "get_plan", "propose_program", "propose_plan_change", "propose_profile_update", "propose_note",
  "propose_rule_source", "search_research", "draft_session",
];

/** A turn whose answer was lost is found in the stored chat. A chat that ever saved something
 *  counts: which messages are the new ones is not sure here, and a fetch too many costs little. */
export function noteFoundTurn(chat: Pick<ChatResponse, "history">): void {
  if (turnChanged(chat, 0)) dropAfterFoundWrite((path) => request(path));
}

/** Whether the coach saved something in this turn. A tool nobody listed counts as a write. */
export function turnChanged(answer: Pick<ChatResponse, "history">, before: number): boolean {
  return answer.history.slice(before).some((m) => {
    const content = (m as { content?: unknown }).content;
    return Array.isArray(content) && content.some((b) => b?.type === "tool_use" && !TOOLS_WITHOUT_A_WRITE.includes(b.name));
  });
}

export function getSessions(days = 56, signal?: AbortSignal): Promise<Session[]> {
  return request(`/sessions?days=${days}`, { signal });
}

/** GET /training-load (tools.get_training_load). */
export type TrainingLoad = {
  daily: { date: string; load: number }[];
  weekly: {
    week_start: string;
    load: number;
    sessions: number;
    load_by_sport: Partial<Record<Sport, number>>;
  }[];
  acute_7d_avg: number;
  chronic_28d_avg: number;
  acute_chronic_ratio: number | null;
  /** "not_enough_data" under 28 days since the first logged session; "paused"
   *  while a pause is on (the ratio isn't interpreted then). */
  ratio_status: "ok" | "not_enough_data" | "paused";
  /** Days since the first logged session, today included. */
  history_days: number;
  /** Days of the last 28 a pause left out of both averages (N5). */
  paused_days?: number;
  /** The pause that is on now, if any. */
  pause?: Pause | null;
};

// --- Goals (N2) -------------------------------------------------------------------

export type GoalStatus = "active" | "paused" | "achieved" | "dropped";

type GoalBase = {
  id: number;
  target_date: string | null;
  status: GoalStatus;
  achieved_on: string | null;
  created_on: string;
  /** The date passed while the goal was still open: ask, never "failed". */
  overdue: boolean;
};

export type GradeGoal = GoalBase & {
  kind: "climb_grade";
  grade: Grade;
  climb_mode: "send" | "flash";
  grade_system?: GradeSystem;
  gym_id?: number | null;
  progress: {
    steps: number;
    of: number;
    best_grade: Grade | null;
    best_count_28d: number;
    reached_on: string | null;
    /** Where it was reached: any gym or outdoors counts when as hard (#98, Q4). */
    reached_with?: { grade: Grade; grade_system: GradeSystem; gym: string | null; about: string | null };
  };
};

export type PaceGoal = GoalBase & {
  kind: "run_pace";
  band: DistanceBand;
  target_pace: number;
  start_pace: number | null;
  progress: {
    start_pace: number | null;
    now_pace: number | null;
    target_pace: number;
    fraction: number | null;
    reached_on: string | null;
  };
};

export type Goal = GradeGoal | PaceGoal;

export type GoalInput =
  | {
      kind: "climb_grade";
      grade: Grade;
      climb_mode: "send" | "flash";
      target_date?: string | null;
      grade_system?: GradeSystem;
      gym_id?: number | null;
    }
  | { kind: "run_pace"; band: DistanceBand; target_pace: number; target_date?: string | null };

export function getGoals(signal?: AbortSignal): Promise<Goal[]> {
  return request("/goals", { signal });
}

export function addGoal(input: GoalInput): Promise<Goal> {
  return request("/goals", { method: "POST", body: JSON.stringify(input) });
}

/** Move or remove the date (`target_date: null`), or pause, resume or let go. */
export function changeGoal(
  id: number,
  change: { target_date?: string | null; status?: "active" | "paused" | "dropped" },
): Promise<Goal> {
  return request(`/goals/${id}`, { method: "PATCH", body: JSON.stringify(change) });
}

export function deleteGoal(id: number): Promise<void> {
  return request(`/goals/${id}`, { method: "DELETE" });
}

// --- Pauses (N5) ------------------------------------------------------------------

export const PAUSE_REASONS = ["injury", "illness", "travel", "other"] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

export type Pause = {
  id: number;
  start_date: string;
  planned_end: string | null;
  ended_on: string | null;
  reason: PauseReason;
  body_part: string | null;
  pain: number | null;
  note: string | null;
  resume_choice: "continue" | "fresh" | null;
};

export type PauseStart = {
  reason: PauseReason;
  body_part?: string | null;
  pain?: number | null;
  note?: string | null;
  planned_end?: string | null;
};

export function getPause(signal?: AbortSignal): Promise<{ active: Pause | null; recent: Pause | null }> {
  return request("/pause", { signal });
}

export function startPause(input: PauseStart): Promise<Pause> {
  return request("/pause", { method: "POST", body: JSON.stringify(input) });
}

/** Edit the break that is on (#82). Every field is replaced; the start date stays. */
export function editPause(input: PauseStart): Promise<Pause> {
  return request("/pause", { method: "PATCH", body: JSON.stringify(input) });
}

export function endPause(resumeChoice: "continue" | "fresh"): Promise<Pause> {
  return request("/pause/end", { method: "POST", body: JSON.stringify({ resume_choice: resumeChoice }) });
}

export type TrendWord = "improving" | "flat" | "declining" | "not enough data";

export type Trend = {
  recent: number | null;
  baseline: number | null;
  recent_sessions: number;
  baseline_sessions: number;
  trend: TrendWord;
};

export const DISTANCE_BANDS = ["under_7km", "7_to_15km", "over_15km"] as const;
export type DistanceBand = (typeof DISTANCE_BANDS)[number];

export type RunningProgression = {
  last_session: string | null;
  days_since_last_session: number | null;
  sessions: number;
  weekly: {
    week_start: string;
    runs: number;
    distance_km: number;
    duration_min: number;
    pace_min_per_km: number | null;
    pace_by_distance: Partial<Record<DistanceBand, { runs: number; pace_min_per_km: number | null }>>;
  }[];
  trends: {
    distance_km_per_week: Trend;
    duration_min_per_week: Trend;
    pace_min_per_km: Trend;
    pace_by_distance: Record<DistanceBand, Trend>;
  };
};

export type SendRate = { sent: number; tried: number; rate: number };

export type ClimbingProgression = {
  last_session: string | null;
  days_since_last_session: number | null;
  sessions: number;
  /** The grades the numbers are measured on (1 = the first): the main gym's
   *  colours, or V. Levels in trends are places on this scale (#98). */
  grade_scale: Grade[];
  /** Swatch (null for V/Font) and approximate range per grade_scale entry. */
  grade_scale_detail?: { name: Grade; colour: string | null; range: string | null }[];
  /** The gym the scale belongs to, or null for V. */
  grade_scale_gym?: string | null;
  weekly: {
    week_start: string;
    sessions: number;
    climbs: number;
    hardest_sent: Grade | null;
    flash_grade: Grade | null;
    /** Places on grade_scale (1 = its first grade), possibly between two (#99). */
    hardest_sent_level?: number | null;
    flash_level?: number | null;
    hardest_sent_colour?: string | null;
    flash_colour?: string | null;
    send_rate_by_grade: Partial<Record<Grade, SendRate>>;
  }[];
  trends: {
    climbs_per_week: Trend;
    avg_session_hardest_sent: Trend & { recent_grade: Grade | null; baseline_grade: Grade | null };
    avg_session_flash_grade: Trend & { recent_grade: Grade | null; baseline_grade: Grade | null };
    send_rate_by_grade: Partial<Record<Grade, Trend>>;
  };
};

/** GET /progression (tools.calculate_progression). */
export type Progression = {
  weeks: number;
  today: string;
  trend_rule: string;
  /** Days of the trend windows a pause or a fresh start left out (N5). */
  paused_days?: number;
  running: RunningProgression;
  climbing: ClimbingProgression;
};

/** With `sport` (the Dashboard filter, #46), load, sessions and the ratio count that sport only. */
export function getTrainingLoad(weeks = 8, signal?: AbortSignal, sport?: Sport): Promise<TrainingLoad> {
  return request(`/training-load?weeks=${weeks}${sport ? `&sport=${sport}` : ""}`, { signal });
}

/** The all-sports load with each sport's own under `by_sport`, in one request,
 *  so the Dashboard filter (#46) switches without fetching. A backend from
 *  before `by_sport` leaves it out; lib/dashboard-data.ts then fetches per sport. */
export function getTrainingLoadBySport(
  weeks = 8,
  signal?: AbortSignal,
): Promise<TrainingLoad & { by_sport?: Record<Sport, TrainingLoad> }> {
  return request(`/training-load?weeks=${weeks}&by_sport=true`, { signal });
}

export function getProgression(weeks = 8, signal?: AbortSignal): Promise<Progression> {
  return request(`/progression?weeks=${weeks}`, { signal });
}
