// Every message the app shows when a usage limit stops the coach (#129, #130).
// Edit the words here; the backend only sends which limit was hit
// (backend/limits.py). No blame, and logging by hand always still works.

/** What the backend's 429 / 403 body says. */
export type LimitBody = {
  limit: "closed_beta" | "global_month" | "global_day" | "hourly" | "daily" | "plan_readings";
  retry_after_minutes?: number;
  /** Only with global_month, and only when SUPPORT_URL is set on the backend. */
  support_url?: string;
};

export const LIMITS = ["closed_beta", "global_month", "global_day", "hourly", "daily", "plan_readings"] as const;

/** "in 12 minutes", "in about 3 hours". */
export function waitText(minutes: number | undefined): string {
  if (!minutes || minutes <= 1) return "in a minute";
  if (minutes < 60) return `in ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "in about an hour" : `in about ${hours} hours`;
}

export const CLOSED_BETA = {
  title: "By invitation for now",
  body: "This account is not on the list yet. If you think it should be, ask the person who invited you.",
};

/** The message for each limit: a title and a sentence. "plan": a reading of a pasted plan, which
 *  is no message, so the words that speak of messages are changed. */
export function limitMessage(body: LimitBody, asked: "chat" | "plan" = "chat"): { title: string; text: string } {
  const plan = asked === "plan";
  switch (body.limit) {
    case "global_month":
      return {
        title: "The coach is resting until the 1st",
        text:
          "This month's free coach budget is used up. Treningsagent is built and paid for by one student, and every " +
          `${plan ? "reading of a plan" : "message"} costs real money. Logging still works, and the coach is back on the 1st.`,
      };
    case "global_day":
      return {
        title: "The coach is taking a break",
        text: "The coach is taking a break for the rest of the day. Logging still works.",
      };
    case "hourly":
      return {
        title: plan ? "That's a lot for one hour" : "That's a lot of messages for one hour",
        text: `You can ${plan ? "read a plan" : "message the coach"} again ${waitText(body.retry_after_minutes)}. Logging still works.`,
      };
    case "daily":
      return {
        title: "That's today's coach time used",
        text: `The coach is back ${waitText(body.retry_after_minutes)}, tomorrow. Logging still works.`,
      };
    case "plan_readings":
      return {
        title: "That's today's readings used",
        text: `The app can read a plan for you again ${waitText(body.retry_after_minutes)}, tomorrow. Your text and your corrections are still here.`,
      };
    case "closed_beta":
      return { title: CLOSED_BETA.title, text: CLOSED_BETA.body };
  }
}

export const SUPPORT_LABEL = "Support the app";
