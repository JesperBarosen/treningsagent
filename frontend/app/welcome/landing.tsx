"use client";

import { useEffect, useState } from "react";
import { frame, LAYER_Z, openPlace, progress, scrollFor, tilt } from "@/lib/landing-motion";
import { hasSession } from "@/lib/supabase/session-cookie";
import { STEPS } from "./words";

/** Room that must be left for the phone under the text of a step, in px. */
const PHONE_AT_LEAST = 120;

/** A session can end by itself, and then nobody signed out. So this page, for nobody signed in,
 *  removes what that visit left on the device. The code for it comes only when something is left. */
export function ForgetVisit() {
  useEffect(() => {
    if (hasSession()) return;
    try {
      if (![localStorage, sessionStorage].some((s) => Object.keys(s).some((k) => k.startsWith("treningsagent.")))) return;
    } catch {
      return; // blocked storage: nothing can be left
    }
    // With no answer the next visit here, or the sign-in page, removes it.
    import("@/lib/forget-visit").then((m) => { if (!hasSession()) m.forgetVisit(); }, () => {});
  }, []);
  return null;
}

/** Moves the landing page's phone, level and steps with the scroll, and draws the
 *  three marks at the right. The page works without it: landing.css sets the
 *  first step, and reduced motion or a screen that is too low for the text gives
 *  a plain page with the steps under each other. The page's own scroll is never
 *  touched, so a wheel, a finger, the keys and a screen reader work as anywhere. */
export function LandingMotion() {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const site = document.querySelector<HTMLElement>("[data-site]")!;
    const stage = site.querySelector<HTMLElement>("[data-stage]")!;
    const get = (name: string) => site.querySelector<HTMLElement>(`[${name}]`)!;
    const [cta, level, phone, turning] = [get("data-cta"), get("data-level"), get("data-phone"), get("data-tilt")];
    const steps = [...site.querySelectorAll<HTMLElement>("[data-step]")];
    const layer = Object.fromEntries((Object.keys(LAYER_Z) as (keyof typeof LAYER_Z)[]).map((name) => [name, get(`data-layer="${name}"`)])) as Record<keyof typeof LAYER_Z, HTMLElement>;
    const moving = [level, phone, turning, ...steps, ...Object.values(layer)];
    const wide = matchMedia("(min-width: 900px)");
    const calm = matchMedia("(prefers-reduced-motion: reduce)");

    let at = -1; // what is drawn; -1 is nothing yet
    let next = 0;
    let staged = false;
    let screen = 1;
    let edge = 39;
    let place: ReturnType<typeof openPlace> | undefined;
    let width = window.innerWidth;

    function draw() {
      const f = frame(at, wide.matches, { edge, room: Math.min(1, width / 1280), place });
      steps.forEach((el, i) => {
        el.style.opacity = f.steps[i].opacity.toFixed(3);
        el.style.transform = `translateY(${f.steps[i].y.toFixed(1)}px)`;
        el.style.pointerEvents = f.steps[i].opacity ? "auto" : "none";
      });
      level.style.transform = `translateY(${f.level.toFixed(2)}%)`;
      phone.style.transform = `translate(${f.across.toFixed(2)}vw, ${(-f.up).toFixed(1)}px)`;
      turning.style.transform = tilt(f);
      for (const [name, el] of Object.entries(layer)) el.style.transform = `translateZ(${(f.open * f.spread * LAYER_Z[name as keyof typeof LAYER_Z]).toFixed(1)}px)`;
      layer.coach.style.opacity = f.coach.toFixed(3);
      // What is wholly covered is not drawn at all.
      const show = (el: HTMLElement, on: boolean) => { el.style.visibility = on ? "visible" : "hidden"; };
      show(layer.plan, f.open > 0);
      show(layer.paper, f.open > 0);
      show(layer.coach, f.coach > 0);
      show(layer.today, f.coach < 1);
      setStep(Math.round(at));
    }

    function follow() {
      next = 0;
      const to = progress(window.scrollY, screen);
      if (to === at) return;
      at = at < 0 || Math.abs(to - at) < 0.002 ? to : at + (to - at) * 0.14;
      draw();
      if (at !== to) next = requestAnimationFrame(follow);
    }

    const onScroll = () => {
      if (staged && !next) next = requestAnimationFrame(follow);
    };

    /** The top of the button, with a phone's own bars showing. */
    const buttonTop = () => Math.min(window.innerHeight, document.documentElement.clientHeight) - (window.innerHeight - cta.getBoundingClientRect().top);

    /** Whether the text of every step has room beside the phone and the button. */
    function fits(): boolean {
      const bottom = buttonTop();
      const top = stage.getBoundingClientRect().top;
      return steps.every((el, i) => {
        const end = el.offsetTop + el.offsetHeight + top - Math.min(top, 0);
        return wide.matches ? end <= (i === 1 ? window.innerHeight : bottom) - 16 : end + PHONE_AT_LEAST <= bottom;
      }) && steps.every((el) => el.scrollWidth <= el.clientWidth);
    }

    function setUp() {
      delete site.dataset.flow;
      staged = getComputedStyle(stage).position === "sticky" && fits();
      if (!staged) {
        cancelAnimationFrame(next);
        next = 0;
        site.dataset.flow = "";
        moving.forEach((el) => el.removeAttribute("style"));
        return;
      }
      screen = stage.offsetHeight;
      // The level stops under the text of the second step, not behind its last line.
      const under = steps[1].offsetTop + steps[1].offsetHeight + 16;
      edge = Math.max(39, (under / screen) * 100);
      // All the open layers have room between that text and the button.
      place = openPlace({ width: window.innerWidth, top: under + 8, bottom: buttonTop() - 12, middle: phone.offsetTop + phone.offsetHeight / 2 });
      at = -1;
      follow();
    }

    // Tab, or a screen reader, reached a link in a step that is not shown: show it.
    const onFocus = (e: FocusEvent) => {
      const i = steps.findIndex((el) => el.contains(e.target as Node));
      if (staged && i >= 0 && Math.round(progress(window.scrollY, screen)) !== i) window.scrollTo({ top: scrollFor(i, screen), behavior: "instant" });
    };

    const onResize = () => {
      // A phone's own bars come and go while it scrolls. That is no new screen: the
      // stage keeps its height (lvh). A split screen or a keyboard does change it.
      if (width === window.innerWidth && matchMedia("(pointer: coarse)").matches && (!staged || stage.offsetHeight === screen)) return;
      width = window.innerWidth;
      setUp();
    };
    // Larger text or a font that comes in changes how tall the steps are.
    const sizes = new ResizeObserver(() => {
      const now = steps.map((el) => el.scrollHeight).join();
      if (now !== seen) {
        setUp();
        seen = steps.map((el) => el.scrollHeight).join();
      }
    });
    let seen = "";

    setUp();
    steps.forEach((el) => sizes.observe(el));
    calm.addEventListener("change", setUp);
    stage.addEventListener("focusin", onFocus);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, { passive: true });

    // A visitor who signed in meanwhile and goes back must get Today here, not a
    // page the browser kept.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted && hasSession()) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => {
      cancelAnimationFrame(next);
      sizes.disconnect();
      calm.removeEventListener("change", setUp);
      stage.removeEventListener("focusin", onFocus);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  function go(i: number) {
    window.scrollTo({ top: scrollFor(i, document.querySelector<HTMLElement>("[data-stage]")!.offsetHeight), behavior: "instant" });
  }

  return (
    <nav data-marks="" data-moment="" aria-label="Parts of the page">
      {STEPS.map(({ mark }, i) => (
        <button key={mark} type="button" onClick={() => go(i)} aria-label={mark} aria-current={step === i ? "step" : undefined} className="group grid size-12 place-items-center">
          <span className="h-0.5 w-7 scale-x-[0.36] bg-ink opacity-60 transition-[scale,opacity] duration-200 group-aria-[current=step]:scale-x-100 group-aria-[current=step]:opacity-100" />
        </button>
      ))}
    </nav>
  );
}
