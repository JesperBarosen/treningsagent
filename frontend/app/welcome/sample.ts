// What the phone on the landing page shows: the demo's athlete on its Thursday,
// worked out by the same functions as the app's own screens. Read when the page
// is built, so none of this data goes to the browser as a file.

import type { ChatResponse, Plan, Session } from "@/lib/api";
import answers from "@/lib/demo/data/answers.json";
import thursday from "@/lib/demo/data/day-3.json";
import { comingUp, todayPlan, weekStrip } from "@/lib/today";
import { planWeeks } from "@/lib/plan-numbers";
import { weekDays } from "@/lib/plans";

export const PLAN = thursday.responses.plans.current as unknown as Plan;
export const SESSIONS = thursday.responses.sessions as unknown as Session[];
export const TODAY = PLAN.today!;

const hero = todayPlan(PLAN, TODAY);
if (hero.kind !== "session") throw new Error("the demo's Thursday has a session that is not done");
export const SESSION = hero.session;
export const NEXT = comingUp(PLAN, TODAY, hero);
export const STRIP = weekStrip(PLAN, SESSIONS, TODAY);

export const WEEKS = planWeeks(PLAN);
export const WEEK = PLAN.current_week!;
const dates = weekDays(PLAN.start_date, WEEK);
export const WEEK_SESSIONS = PLAN.sessions.filter((s) => dates.includes(s.date)).sort((a, b) => a.date.localeCompare(b.date));

/** The week's longest run that is still ahead, and the most rule L1a lets it be:
 *  10% more than the longest run of the 30 days before it (backend/plans.py). */
export const LONG_RUN = WEEK_SESSIONS.filter((s) => s.sport === "running" && s.date > TODAY).sort((a, b) => b.target!.distance_km! - a.target!.distance_km!)[0];
const from = new Date(Date.parse(LONG_RUN.date) - 30 * 86_400_000).toISOString().slice(0, 10);
const longest = Math.max(...SESSIONS.filter((s) => s.sport === "running" && s.date >= from && s.date < LONG_RUN.date).map((s) => s.distance_km ?? 0));
export const LIMIT_KM = String(Math.round(longest * 1.1 * 10) / 10);

const research = answers.answers.find((a) => a.id === "research")!;
export const QUESTION = research.question;
export const ANSWER = research.responses.at(-1) as unknown as ChatResponse;
