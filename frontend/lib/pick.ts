/** Which of `count` equal steps a tap landed on, from 0. The iPhone's own range
 *  input only moves when its knob is dragged, so the sliders and the bars read a
 *  tap on the rest of the track themselves. Null when there is nothing to
 *  measure (a click made by the keyboard, or no layout). Also for a finger's pointerup: a touch
 *  on a range input sends no click, and no input either on the value it has. */
export function stepAt(e: { type?: string; clientX: number; detail?: number; currentTarget: Element }, count: number): number | null {
  const box = e.currentTarget.getBoundingClientRect();
  if (!box.width || (e.detail === 0 && e.type !== "pointerup")) return null;
  return Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * count)));
}
