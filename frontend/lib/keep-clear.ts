/** A bar that stays at the bottom of the page lies over what is under it: a
 *  control that gets the focus is scrolled clear of it. Measured, since the bar
 *  grows with an error and with large text. A bar that would take a large part of
 *  a low screen (large text, a keyboard) gets `data-tall`, and then it stands at
 *  the end of the page instead (`data-tall:static`). A ref callback. */
export function keepClearOfBar(bar: HTMLElement | null) {
  const main = bar?.closest<HTMLElement>("main");
  if (!bar || !main) return;
  const scrollers = [main, document.documentElement];
  const seen = window.visualViewport;
  const pad = () => {
    const room = Math.min(main.clientHeight || Infinity, seen?.height ?? window.innerHeight);
    bar.toggleAttribute("data-tall", bar.offsetHeight > 0.35 * room);
    const lifted = parseFloat(getComputedStyle(bar).bottom) || 0;
    scrollers.forEach((s) => (s.style.scrollPaddingBottom = `${bar.offsetHeight + lifted + MENU}px`));
  };
  // A keyboard lifts the bar in the next frame.
  const later = () => requestAnimationFrame(pad);
  pad();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(pad);
  observer?.observe(bar);
  seen?.addEventListener("resize", later);
  return () => {
    observer?.disconnect();
    seen?.removeEventListener("resize", later);
    scrollers.forEach((s) => (s.style.scrollPaddingBottom = ""));
  };
}

/** The phone menu under the bar, and some air. */
const MENU = 72;
