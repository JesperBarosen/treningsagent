"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BigNumber, widthInEm } from "@/components/big-number";
import { ConfirmDelete } from "@/components/confirm-delete";
import { climbLabel, ClimbMark } from "@/components/grade";
import { PencilIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { SessionForm } from "@/components/session-form";
import { Button } from "@/components/states";
import { TagList } from "@/components/tag-list";
import {
  ApiError,
  deleteSession,
  getProgression,
  GRADES,
  updateSession,
  type Climb,
  type Session,
  type SessionInput,
} from "@/lib/api";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { formatPace, nf, parseDay, sportName, todayIso } from "@/lib/format";
import { longDay } from "@/lib/plan-numbers";
import { climbGroups, compared, paceOf, sessionLead } from "@/lib/session-numbers";

/** A logged session: a page over the page on a phone, a centred dialog from `sm`.
 *  Uses <dialog> for focus trapping, Escape and the backdrop for free. */
export function SessionSheet({
  session,
  onClose,
  onChanged,
  startEditing = false,
}: {
  session: Session | null;
  onClose: () => void;
  /** After an edit (with the updated session) or a delete (with nothing):
   *  the parent closes the sheet and reloads or updates what it shows. */
  onChanged: (updated?: Session) => void;
  /** Open straight in the edit form; Cancel then closes the sheet. */
  startEditing?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (session && !dialog.open) dialog.showModal();
    if (!session && dialog.open) dialog.close();
  }, [session]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()} // backdrop click
      aria-labelledby="session-title"
      className="m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-elevated text-ink backdrop:bg-canvas/60 sm:m-auto sm:h-auto sm:max-h-[88dvh] sm:max-w-lg sm:rounded-lg sm:shadow-sheet"
    >
      {session && (
        <SheetBody
          key={session.id}
          session={session}
          onClose={onClose}
          onChanged={onChanged}
          startEditing={startEditing}
        />
      )}
    </dialog>
  );
}

function withOrdinals(climbs: SessionInput["climbs"]): Climb[] | undefined {
  return climbs?.map((c) => {
    const legacy = (GRADES as readonly string[]).indexOf(c.grade);
    return { ...c, grade_ordinal: c.grade_system && c.grade_system !== "gym" ? null : legacy + 1 || null };
  });
}

function SheetBody({
  session,
  onClose,
  onChanged,
  startEditing,
}: {
  session: Session;
  onClose: () => void;
  onChanged: (updated?: Session) => void;
  startEditing: boolean;
}) {
  const [editing, setEditing] = useState(startEditing);
  const title = useRef<HTMLHeadingElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const was = useRef(startEditing);
  // Edit and Cancel take each other's place, so the focus goes to what came instead.
  useEffect(() => {
    if (was.current !== editing) (editing ? title : edit).current?.focus();
    was.current = editing;
  }, [editing]);

  if (!editing) {
    return (
      <Details
        session={session}
        onClose={onClose}
        action={
          <button ref={edit} type="button" onClick={() => setEditing(true)} aria-label="Edit" className="grid size-11 place-items-center rounded-md text-ink">
            <PencilIcon size={22} />
          </button>
        }
      >
        <DeleteSession id={session.id} onDeleted={() => onChanged()} />
      </Details>
    );
  }
  return (
    <div className="p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6">
      <h2 ref={title} id="session-title" tabIndex={-1} className="mb-4 text-lg font-semibold outline-none">
        Edit session
      </h2>
      <SessionForm
        session={session}
        editing
        stickySubmit="sheet"
        onCancel={() => (startEditing ? onClose() : setEditing(false))}
        onSubmit={async (input) => {
          const updated = await updateSession(session.id, input);
          // PATCH returns the session without its climbs; the form just sent them.
          onChanged({ ...updated, climbs: updated.climbs ?? withOrdinals(input.climbs) });
        }}
      />
    </div>
  );
}

/** Delete behind a second tap, so one slip can't lose a session. */
function DeleteSession({ id, onDeleted }: { id: number; onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const kept = useRef(false);
  useEffect(() => {
    if (!asking && kept.current) box.current?.querySelector("button")?.focus();
    kept.current = false;
  }, [asking]);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await deleteSession(id);
      onDeleted();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't delete the session.");
      setBusy(false);
    }
  }

  return (
    <div ref={box} className="border-t border-line-strong pt-3">
      {asking ? (
        <ConfirmDelete
          title="Delete session"
          question="Delete this session?"
          busy={busy}
          error={error}
          onDelete={remove}
          onKeep={() => {
            kept.current = true;
            setError(null);
            setAsking(false);
          }}
        />
      ) : (
        <Button variant="danger" onClick={() => setAsking(true)} className="-ml-3">
          Delete session
        </Button>
      )}
    </div>
  );
}

/** The number leads, then what the session was made of, under thin lines. */
function Details({ session: s, onClose, action, children }: { session: Session; onClose: () => void; action: ReactNode; children: ReactNode }) {
  const lead = sessionLead(s);
  const pace = s.distance_km ? paceOf(s) : null;
  const hardest = s.climbs?.length ? s.hardest_sent_grade : undefined;
  const facts: [string, string][] = [];
  if (lead.rest !== "minutes") facts.push([nf.format(s.duration_min), "minutes"]);
  if (s.distance_km && lead.rest !== "km") facts.push([String(s.distance_km), "km"]);
  if (pace) facts.push([formatPace(pace), "per km"]);
  facts.push([String(s.effort), "effort"]);
  if (hardest) facts.push([hardest.charAt(0).toUpperCase() + hardest.slice(1), "hardest sent"]);
  if (s.elevation_m) facts.push([nf.format(s.elevation_m), "m of climbing"]);
  if (s.load !== undefined) facts.push([nf.format(s.load), "load"]);
  const year = parseDay(s.date).getFullYear();
  const day = `${longDay(s.date)}${year === new Date().getFullYear() ? "" : ` ${year}`}`;

  return (
    <div className="flex min-h-full flex-col gap-4 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:page-ground sm:px-6 sm:pt-2">
      <PageHeader title={sportName(s)} titleId="session-title" back={onClose} actions={action} />
      <div {...REVEAL_UNIT} className="-mt-1 -ml-1">
        <BigNumber value={lead.value} caption={<span className="pl-1">{`${lead.rest}, ${day}`}</span>} />
      </div>

      <LineSection label="The session" side>
        <dl {...REVEAL_UNIT} className="flex flex-wrap gap-3">
          {facts.map(([value, label]) => (
            // As wide as the number needs at its full size ("Purple"), and never narrower than its label.
            <div key={label} className="flex max-w-full min-w-0 flex-1 flex-col-reverse justify-end" style={{ flexBasis: `${Math.max(4.25, widthInEm(value) * 1.75)}rem` }}>
              <dt className="text-meta text-ink-muted">{label}</dt>
              <dd>
                <BigNumber size="stat" as="span" value={value} />
              </dd>
            </div>
          ))}
        </dl>
        {s.load !== undefined && <p className="mt-2 text-meta text-ink-muted">Load is minutes × effort (session-RPE).</p>}
      </LineSection>

      {s.climbs && s.climbs.length > 0 && <Climbs climbs={s.climbs} />}
      <Compared session={s} />

      {s.fields && s.fields.length > 0 && (
        // A template's values (#101): labels stay visible in discreet mode, values blur (Q6).
        <LineSection label="What you did" side>
          <dl className="space-y-2">
            {s.fields.map((f) => (
              <div key={f.key} className="min-w-0 [overflow-wrap:anywhere]">
                <dt className="text-meta text-ink-muted">{f.label}</dt>
                <dd {...SENSITIVE}>{f.text}</dd>
              </div>
            ))}
          </dl>
        </LineSection>
      )}
      {s.tags && s.tags.length > 0 && (
        <LineSection label="How it felt" side>
          <TagList tags={s.tags} />
        </LineSection>
      )}
      {s.notes && (
        <LineSection label="Notes" side>
          <p {...SENSITIVE} className="whitespace-pre-line [overflow-wrap:anywhere]">
            {s.notes}
          </p>
        </LineSection>
      )}
      {children}
    </div>
  );
}

/** One row a grade, easiest first, with a circle for each climb. */
function Climbs({ climbs }: { climbs: Climb[] }) {
  const { groups, shared } = climbGroups(climbs);
  return (
    <LineSection label="Climbs" side>
      <ul className="-mt-2 divide-y divide-line">
        {groups.map((g) => (
          <li key={g.key} {...REVEAL_UNIT} className="flex min-h-15 flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2">
            <div {...SENSITIVE} className="min-w-20 flex-1 [overflow-wrap:anywhere]">
              <p className="text-lg leading-6 capitalize">{g.grade}</p>
              {g.about && <p className="text-meta text-ink-muted">{g.about}</p>}
            </div>
            <div {...SENSITIVE} className="flex max-w-full flex-wrap justify-end gap-2">
              {g.climbs.map((c, i) => (
                <ClimbMark key={i} climb={c} label={climbLabel(c)} />
              ))}
            </div>
            {g.notes.map((n, i) => (
              <p key={i} {...SENSITIVE} className="w-full text-meta [overflow-wrap:anywhere] text-ink-muted">
                {n}
              </p>
            ))}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-meta text-ink-muted">
        {shared && `${shared}. `}The number is tries, so a filled 1 is a flash. An open ring was not sent.
      </p>
    </LineSection>
  );
}

/** The backend's trend for this kind of session, in words. Nothing while it
 *  loads, or when there is nothing to compare: it is an extra. */
function Compared({ session: s }: { session: Session }) {
  const [text, setText] = useState<string | null>(null);
  const comparable = Boolean(s.climbs?.length || (s.sport === "running" && s.distance_km));
  useEffect(() => {
    if (!comparable) return;
    const controller = new AbortController();
    getProgression(8, controller.signal)
      .then((p) => setText(compared(s, p, todayIso())))
      .catch(() => {});
    return () => controller.abort();
  }, [s, comparable]);
  if (!text) return null;
  return (
    <LineSection label="Compared" side>
      <p {...SENSITIVE}>{text}</p>
    </LineSection>
  );
}
