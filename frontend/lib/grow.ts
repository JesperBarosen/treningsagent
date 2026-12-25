// One thing becomes the next (DESIGN.md, "Motion"): the Start button grows until
// it is the dark screen of the run, and a scene that goes fades out over the one
// that comes. Both are pictures laid over the real screen, which is already
// there, so nothing waits for them. With reduced motion there are none.

import { reducedMotion } from "./motion";

const GROW_MS = 600;
const EASE = "cubic-bezier(0.3, 0.8, 0.2, 1)";
/** The next screen never came: take the cover away. */
const GIVE_UP_MS = 4000;

let cover: { el: HTMLElement; grown: Promise<unknown> } | null = null;

const still = (el: HTMLElement) => typeof el.animate !== "function" || reducedMotion();

/** Call it in the tap on Start, before the page changes. */
export function growFrom(button: HTMLElement | null | undefined): void {
  if (!button || still(button)) return;
  cover?.el.remove();
  const at = button.getBoundingClientRect();
  const look = getComputedStyle(button);
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.dataset.moment = "";
  el.dataset.cover = "";
  el.className = "fixed inset-0 z-50 bg-canvas";
  const label = document.createElement("span");
  label.textContent = button.textContent;
  label.className = "absolute grid place-items-center text-lg font-semibold";
  Object.assign(label.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px`, color: look.color });
  el.append(label);
  document.body.append(el);

  const right = window.innerWidth - at.right;
  const bottom = window.innerHeight - at.bottom;
  const grown = el.animate(
    [{ clipPath: `inset(${at.top}px ${right}px ${bottom}px ${at.left}px round ${look.borderRadius})` }, { clipPath: "inset(0px 0px 0px 0px round 0px)" }],
    { duration: GROW_MS, easing: EASE, fill: "both" },
  );
  el.animate([{ backgroundColor: look.backgroundColor }, { backgroundColor: getComputedStyle(el).backgroundColor }], { duration: 400, easing: "ease-out", fill: "both" });
  label.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "both" });
  const mine = { el, grown: grown.finished.catch(() => {}) };
  cover = mine;
  setTimeout(() => {
    if (cover === mine) uncover();
  }, GIVE_UP_MS);
}

/** The screen that the button grew into is there: let it show through. */
export function uncover(): void {
  const now = cover;
  cover = null;
  if (!now) return;
  void now.grown.then(() => {
    const out = now.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease-out", fill: "both" });
    now.el.style.pointerEvents = "none";
    out.finished.catch(() => {}).then(() => now.el.remove());
  });
}

/** Leaves a picture of `scene` that fades and lifts away while the next one rises. */
export function fadeAway(scene: HTMLElement | null): void {
  const home = scene?.closest<HTMLElement>("[data-moment-full]");
  if (!scene || !home || still(scene)) return;
  const box = scene.getBoundingClientRect();
  const copy = scene.cloneNode(true) as HTMLElement;
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.dataset.leaving = "";
  for (const el of [copy, ...copy.querySelectorAll("*")]) for (const name of ["id", "data-testid"]) el.removeAttribute(name);
  Object.assign(copy.style, { position: "absolute", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, pointerEvents: "none" });
  home.append(copy);
  copy
    .animate([{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: "0 -22px" }], { duration: 350, easing: EASE, fill: "both" })
    .finished.catch(() => {})
    .then(() => copy.remove());
}
