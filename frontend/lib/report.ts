// Tells the maintainer that the app failed here (session 11): one small event to Sentry, which sends
// an email. The backend has its own (backend/alerts.py), and this side reports only what that one
// can't see: a crash in the browser, a save that goes past the API, and an API that gives no answer.
//
// The event is built from known fields and nothing else: the error's type, file and line in our own
// code, the page without ids, the release, the browser's name and a random id. Never an error's text,
// what is on the screen, an address with an id in it, or who the user is. So there is no Sentry
// library here: it collects all of those by default. Docs: docs/architecture.md, "When something fails".

import { isDemo } from "./demo/mode";

/** Both are put in when the app is built. Without the first one nothing is sent. */
const DSN = () => process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";
const RELEASE = () => process.env.NEXT_PUBLIC_RELEASE ?? "";

/** A page that fails over and over sends a few events, not hundreds. */
const MOST = 5;
const FRAMES = 20;

type Frame = { filename: string; lineno: number; colno: number; in_app: true };

let sent = 0;
const seen = new Set<string>();
let known = new WeakSet<object>();

/** The words that our own addresses are made of. Anything else in one is an id. */
const WORDS = new Set(
  ("account auth break changes chat chats claims closed-beta coach colours confirm conversations dashboard demo end events exercises feedback goals gyms health import latest leave link " +
    "log not-here notes pause plan planned-sessions plans privacy profile progression proposal read research review rule-proposals rules session sessions sign-in starters suggestions templates training-load undo welcome you").split(" "),
);

/** "/plans/12/changes" is "/plans/[id]/changes". */
export function routeOf(path: string): string {
  const parts = path.split(/[?#]/)[0].split("/").filter(Boolean);
  return `/${parts.map((p) => (WORDS.has(p) ? p : "[id]")).join("/")}`;
}

/** The name and nothing more: no version and no device. */
export function browserOf(agent: string): string {
  if (/Edg/.test(agent)) return "Edge";
  if (/Firefox|FxiOS/.test(agent)) return "Firefox";
  if (/Chrome|CriOS/.test(agent)) return "Chrome";
  return /Safari|AppleWebKit/.test(agent) ? "Safari" : "Other";
}

/** Where in our own files, the outermost first. A stack starts with the error's text, so only a
 *  line that ends in the address of one of our files counts, and only that address is kept. */
export function framesOf(stack: unknown, origin = window.location.origin): Frame[] {
  if (typeof stack !== "string") return [];
  const out: Frame[] = [];
  for (const line of stack.split("\n")) {
    const m = /((?:https?|capacitor):\/\/[^\s()@]+?)(\/_next\/static\/[\w~.\-/]+\.js)(?:\?[^\s():]*)?:(\d{1,9}):(\d{1,9})\)?\s*$/.exec(line);
    if (m && m[1] === origin) out.push({ filename: m[1] + m[2], lineno: Number(m[3]), colno: Number(m[4]), in_app: true });
  }
  return out.slice(0, FRAMES).reverse();
}

/** The error's class. A name can be set to anything, so only one we know counts. */
const TYPES = new Set(
  ("TypeError RangeError ReferenceError SyntaxError URIError EvalError AggregateError InvariantError " +
    "DataCloneError InvalidStateError NotAllowedError NotFoundError NotSupportedError QuotaExceededError SecurityError").split(" "),
);
const typeOf = (error: unknown) => (error instanceof Error && TYPES.has(error.name) ? error.name : "Error");

function envelope(type: string, route: string, frames: Frame[]): string {
  const id = crypto.randomUUID().replaceAll("-", "");
  const event = {
    event_id: id,
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    transaction: route,
    ...(RELEASE() && { release: RELEASE() }),
    exception: { values: [{ type, ...(frames.length && { stacktrace: { frames } }) }] },
    tags: { browser: browserOf(navigator.userAgent) },
    // Without this Sentry keeps the address that the event came from.
    sdk: { name: "treningsagent.frontend", version: "1", settings: { infer_ip: "never" } },
  };
  return `${JSON.stringify({ event_id: id, sent_at: new Date().toISOString() })}\n{"type":"event"}\n${JSON.stringify(event)}\n`;
}

/** Where to send, from https://<key>@<host>/<project>. */
function addressOf(dsn: string): string | null {
  const m = /^(https?):\/\/(\w+)@([\w.-]+(?::\d+)?)\/(\d+)$/.exec(dsn.trim());
  return m && `${m[1]}://${m[3]}/api/${m[4]}/envelope/?sentry_version=7&sentry_client=treningsagent%2F1&sentry_key=${m[2]}`;
}

/** Sends one event, in the background. The same fault is told once per page load. `type` and
 *  `route` hold no word from the user: callers give a fixed text, or go through routeOf. */
function report(type: string, route: string, frames: Frame[] = []): void {
  try {
    const address = addressOf(DSN());
    if (!address || isDemo()) return;
    const last = frames.at(-1);
    const fault = `${type} ${route} ${last ? `${last.filename}:${last.lineno}:${last.colno}` : ""}`;
    if (seen.has(fault) || sent >= MOST) return;
    seen.add(fault);
    sent++;
    // Plain text needs no question to the server first. No cookies, and no address of this page.
    void fetch(address, {
      method: "POST",
      body: envelope(type, route, frames),
      headers: { "content-type": "text/plain;charset=UTF-8" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Telling of a fault never makes one.
  }
}

/** A lost connection, a request that was stopped, and an answer from the API (which reports its own). */
const NOT_OURS = /^(?:TypeError: )?(load failed|failed to fetch|networkerror when attempting to fetch resource\.?|the network connection was lost\.?|cancelled)$/i;
/** A file of the app that did not come: the network, or a new version of the app since this page opened. */
export const isMissingFile = (error: unknown) => error instanceof Error && error.name === "ChunkLoadError";
function isOurs(error: unknown): boolean {
  if (typeof error !== "object" || error === null || isMissingFile(error)) return false;
  if ("status" in error) return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  return name !== "AbortError" && !(typeof message === "string" && NOT_OURS.test(message.trim()));
}

/** A crash. `shown`: the user saw the error page, so it counts also when no file of ours is in it. */
export function reportCrash(error: unknown, shown = false): void {
  if (!DSN() || typeof window === "undefined" || !isOurs(error) || known.has(error as object)) return;
  const frames = framesOf((error as { stack?: unknown }).stack);
  if (!frames.length && !shown) return; // an extension, or a script that another app put in the page
  known.add(error as object);
  report(typeOf(error), routeOf(window.location.pathname), frames);
}

/** A save that goes straight to the database and failed there. `what` is a fixed text. */
export function reportFailedSave(what: string, error: { message: string }): void {
  if (!NOT_OURS.test(error.message.trim())) report(`Not saved: ${what}`, routeOf(window.location.pathname));
}

/** Vercel stops a request after 300 s (backend/vercel.json). A shorter wait can be the network. */
export const NO_ANSWER_MS = 290_000;
const CHECK_MS = 10_000;
/** Between the two looks: a phone that changes from Wi-Fi to mobile is back by then. */
export const LOOK_AGAIN_MS = 5_000;
let hiddenAt = 0;
let look: Promise<"down" | "up" | "no network"> | null = null;
let told = false;

/** Is the API down? Its address answers something (which can't be read), before and after its own
 *  /health failed, and the same again after some seconds. */
async function lookAt(url: string): Promise<"down" | "up" | "no network"> {
  const ask = (mode: RequestMode) =>
    fetch(`${url}/health`, { mode, cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(CHECK_MS) }).then(
      (r) => mode === "no-cors" || r.ok,
      () => false,
    );
  for (const wait of [0, LOOK_AGAIN_MS]) {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    if (!(await ask("no-cors"))) return "no network";
    if (await ask("cors")) return "up";
    if (!(await ask("no-cors"))) return "no network";
  }
  return "down";
}

/** The API gave no answer at all. That is most often the phone's network, which is no fault. It is one
 *  when the API is down, or when this request waited until the server's limit with the app in front.
 *  A page asks for many things at once, so they share one look, and one event is all that the maintainer gets. */
export async function reportNoAnswer(method: string, path: string, url: string, waitedMs: number, startedAt: number): Promise<void> {
  if (!DSN() || isDemo() || told) return;
  look ??= lookAt(url).finally(() => (look = null));
  const found = await look;
  if (told) return;
  if (found === "down") {
    told = true;
    report("The API is down", "/health");
  } else if (found === "up" && waitedMs >= NO_ANSWER_MS && hiddenAt < startedAt) {
    told = true;
    report("The API gave no answer", `${method} ${routeOf(path)}`);
  }
}

/** Listens for crashes that no page catches. Called once, before the app starts (instrumentation-client.ts). */
export function watchForCrashes(): void {
  if (!DSN()) return;
  window.addEventListener("error", (e) => reportCrash(e.error));
  window.addEventListener("unhandledrejection", (e) => reportCrash(e.reason));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now(); // a locked phone cuts what is on its way
  });
}

/** For the tests. */
export function forgetReports(): void {
  sent = 0;
  seen.clear();
  known = new WeakSet();
  hiddenAt = 0;
  look = null;
  told = false;
}
