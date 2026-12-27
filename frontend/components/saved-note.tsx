import { dayLabel, toIso } from "@/lib/format";
import type { Age } from "@/lib/use-reads";

/** "18:40", "yesterday 21:40", "Mon 21 Dec 21:40". */
export function savedWhen(at: number, now = new Date()): string {
  const then = new Date(at);
  const time = then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = dayLabel(toIso(then), now);
  return day === "Today" ? time : `${day === "Yesterday" ? "yesterday" : day} ${time}`;
}

/** Under a page's header while it shows the copy on this device and the server has not
 *  said that it still holds. Nothing in the normal second before the answer. */
export function SavedNote({ age, className = "" }: { age: Age | null; className?: string }) {
  if (!age) return null;
  return (
    <p role="status" className={`text-meta text-ink-muted ${className}`}>
      {age.kind === "updating" ? "Updating…" : `Saved ${savedWhen(age.at)}. It may be old.`}
    </p>
  );
}
