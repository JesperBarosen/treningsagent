"use client";

import { useCallback, useEffect, useState, type Ref } from "react";
import { BigTitle } from "@/components/big-number";
import { BottomSheet, sheetBehind } from "@/components/bottom-sheet";
import { GradeDot } from "@/components/grade";
import { FIELD, LABEL } from "@/components/field";
import { FormError } from "@/components/form-error";
import { ArrowDownIcon, ArrowUpIcon, ChevronIcon, CloseIcon, PencilIcon, PlusIcon } from "@/components/icons";
import { LeaveQuestion } from "@/components/leave-question";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { Segmented } from "@/components/segmented";
import { Button, ErrorState, Skeleton } from "@/components/states";
import {
  ApiError,
  createGym,
  FONT_GRADES,
  getGoals,
  getGyms,
  getSessions,
  PALETTE,
  updateGym,
  V_GRADES,
  type Goal,
  type Gym,
  type GymColour,
  type GymInput,
  type Session,
} from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { useFormBack } from "@/lib/form-back";
import { activeColours, inkOn, startGym } from "@/lib/grades";
import { usePageSwap } from "@/lib/page-swap";

// Gyms and their colour circuits (#99, docs/custom-log-forms.md 6.5, mockup 5).
// Colours easiest first, moved with up and down buttons; each has a swatch from
// the screen-safe palette and an approximate range as two selects (G2 variant A).
// The gym you used last leads the page, with its colours as bands. A used colour or gym is archived, never deleted, so old climbs keep their name.

type Draft = GymInput & { id: number | null; archived: boolean };

const iconButton = "grid size-11 shrink-0 place-items-center rounded-md text-ink-muted disabled:text-faint";

function emptyDraft(): Draft {
  return {
    id: null,
    archived: false,
    name: "",
    range_system: "v",
    colours: [{ id: null, name: "", colour: PALETTE[1].hex, range: null, archived: false }],
  };
}

function toDraft(g: Gym): Draft {
  return {
    id: g.id,
    archived: g.archived,
    name: g.name,
    range_system: g.range_system,
    colours: g.colours.map(({ id, name, colour, range, archived }) => ({ id, name, colour, range, archived })),
  };
}

/** A year: what "hardest in a year" looks back on, and the most the API gives. */
const YEAR = 366;

/** The colours that the user's goals at this gym ask for, by name. */
const goalColours = (goals: Goal[], gym: Gym) =>
  new Set(goals.flatMap((g) => (g.kind === "climb_grade" && g.gym_id === gym.id && g.status === "active" && !g.progress.reached_on ? [g.grade] : [])));

/** The hardest colour sent at this gym in the last year, or null. */
function hardestSent(sessions: Session[], gym: Gym): GymColour | null {
  const sent = sessions.flatMap((s) => s.climbs ?? []).filter((c) => c.sent && c.gym_id === gym.id);
  return activeColours(gym).findLast((c) => sent.some((s) => (s.gym_grade_id ? s.gym_grade_id === c.id : s.grade === c.name))) ?? null;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function GymsView() {
  const [data, setData] = useState<{ gyms: Gym[]; last: number | null } | null>(null);
  const [error, setError] = useState<{ message: string; offline: boolean } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The colour whose grade is being changed. */
  const [colour, setColour] = useState<GymColour | null>(null);
  // Extras: what is left out when they don't load is only a word on a band.
  const [goals, setGoals] = useState<Goal[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const page = usePageSwap<HTMLDivElement & HTMLFormElement>(draft !== null);

  const load = useCallback((signal?: AbortSignal) => {
    getGyms(signal)
      .then((r) => {
        setData({ gyms: r.gyms, last: r.last_gym_id });
        setError(null);
      })
      .catch((e) => {
        if (!signal?.aborted) setError({ offline: e instanceof ApiError && e.status === null, message: e instanceof ApiError ? e.message : "Couldn't load your gyms." });
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    getGoals(ctrl.signal).then(setGoals).catch(() => {});
    getSessions(YEAR, ctrl.signal).then(setSessions).catch(() => {});
    return () => ctrl.abort();
  }, [load]);

  const closeColour = useCallback(() => setColour(null), []);

  if (draft) {
    return (
      <GymEditor
        ref={page}
        draft={draft}
        onClose={() => setDraft(null)}
        onSaved={() => load()}
      />
    );
  }

  const live = data?.gyms.filter((g) => !g.archived) ?? [];
  const archived = data?.gyms.filter((g) => g.archived) ?? [];
  const lead = data && startGym(data.gyms, data.last);
  const others = live.filter((g) => g !== lead);
  const wanted = lead ? goalColours(goals, lead) : null;
  const hardest = lead && hardestSent(sessions, lead);
  return (
    <div>
      <div ref={page} tabIndex={-1} inert={colour !== null} className={`mx-auto flex max-w-content flex-col gap-6 pb-12 outline-none ${sheetBehind(colour !== null)}`}>
        <div>
          <PageHeader
            title="Gyms"
            back="/you"
            actions={
              lead && (
                <button type="button" aria-label={`Edit ${lead.name}`} onClick={() => setDraft(toDraft(lead))} className="grid size-[44px] place-items-center rounded-md text-ink">
                  <PencilIcon size={22} />
                </button>
              )
            }
          />
          {lead && (
            <div className="mt-3">
              <BigTitle as="h2">{lead.name}</BigTitle>
              <p className="mt-2 text-lg text-ink-muted">Easiest to hardest. Tap a colour to change its grade.</p>
            </div>
          )}
          {data && !lead && (
            <div className="mt-3">
              <BigTitle as="h2">No gyms yet</BigTitle>
              <p className="mt-2 text-lg text-ink-muted">Your first climbing session makes My gym. Or add the gym you climb at now.</p>
            </div>
          )}
        </div>
        {error && <ErrorState offline={error.offline} message={error.message} onRetry={() => load()} />}
        {!data && !error && (
          <div aria-label="Loading your gyms">
            <Skeleton className="mb-6 h-12 w-1/2" />
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="mb-px h-14" />
            ))}
          </div>
        )}
        {lead && (
          <Bands gym={lead} onPick={setColour} says={(c) => [c === hardest && "Hardest in a year", wanted?.has(c.name) && "Your goal"].filter((w): w is string => Boolean(w))} />
        )}
        {others.length > 0 && (
          <LineSection label="Other gyms">
            <GymList gyms={others} onOpen={(g) => setDraft(toDraft(g))} />
          </LineSection>
        )}
        {archived.length > 0 && (
          <details className="border-t border-line-strong pt-1">
            <summary className="flex min-h-11 cursor-pointer items-center text-ink-muted">Archived ({archived.length})</summary>
            <GymList gyms={archived} onOpen={(g) => setDraft(toDraft(g))} />
          </details>
        )}
        {data && (
          <Button className="w-full" onClick={() => setDraft(emptyDraft())}>
            Add a gym
          </Button>
        )}
      </div>
      <BottomSheet open={colour !== null} onClose={closeColour} title={colour ? capital(colour.name) : ""} subtitle={lead?.name}>
        {colour && lead && (
          <ColourGrade
            key={colour.id}
            gym={lead}
            colour={colour}
            onSaved={(gym) => {
              setData((d) => d && { ...d, gyms: d.gyms.map((g) => (g.id === gym.id ? gym : g)) });
              setColour(null);
            }}
          />
        )}
      </BottomSheet>
    </div>
  );
}

/** A gym's colours as bands, easiest first, from edge to edge on a phone. A band is
 *  a real hold's colour, and gets taller the harder it is, so the order also shows
 *  without colour. */
function Bands({ gym, onPick, says }: { gym: Gym; onPick: (c: GymColour) => void; says: (c: GymColour) => string[] }) {
  const colours = activeColours(gym);
  return (
    <ul aria-label={`Colours at ${gym.name}`} className="-mx-5 divide-y divide-grade-ring border-y border-grade-ring sm:-mx-6 md:mx-0">
      {colours.map((c, i) => (
        <li key={c.id}>
          <button
            type="button"
            onClick={() => onPick(c)}
            className="flex w-full flex-wrap items-center gap-x-3 px-5 py-2 text-left text-lg focus-visible:-outline-offset-4 focus-visible:outline-current sm:px-6"
            style={{ background: c.colour, color: inkOn(c.colour), minHeight: 52 + Math.round((30 * i) / Math.max(1, colours.length - 1)) }}
          >
            <span className="min-w-0 text-xl capitalize [overflow-wrap:anywhere]">{c.name}</span>
            {says(c).map((words) => (
              <span key={words} {...SENSITIVE} className="text-sm font-semibold">
                {words}
              </span>
            ))}
            <span {...SENSITIVE} className="ml-auto">
              {c.range_text ?? "No grade yet"}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The grade range of one colour, in a sheet: what most visits here are for. */
function ColourGrade({ gym, colour, onSaved }: { gym: Gym; colour: GymColour; onSaved: (g: Gym) => void }) {
  const [range, setRange] = useState(colour.range);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    // The whole gym, as the editor sends it: the API takes the list of colours as one.
    const { name, range_system, colours } = toDraft(gym);
    try {
      onSaved(await updateGym(gym.id, { name, range_system, colours: colours.map((c) => (c.id === colour.id ? { ...c, range } : c)) }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The grade was not saved. Try again.");
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div>
        <p className={LABEL}>From the easiest grade to the hardest</p>
        <Range name={colour.name} range={range} system={gym.range_system} onChange={setRange} />
      </div>
      <p className="text-meta text-ink-muted">About how hard this colour is. It lets a climb here be compared with one at another gym.</p>
      {error && <FormError>{error}</FormError>}
      <Button type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}

/** Two selects for a colour's range. Choosing one end moves the other when they cross. */
function Range({ name, range, system, onChange }: { name: string; range: GymColour["range"]; system: Gym["range_system"]; onChange: (r: GymColour["range"]) => void }) {
  const scale = system === "v" ? V_GRADES : FONT_GRADES;
  const at = (g: string) => scale.indexOf(g);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <RangeSelect label={`Easiest grade for ${name || "this colour"}`} value={range?.[0] ?? ""} scale={scale}
        onChange={(v) => onChange(v ? [v, range && at(range[1]) >= at(v) ? range[1] : v] : null)} />
      <span className="text-ink-muted" aria-hidden="true">
        –
      </span>
      <RangeSelect label={`Hardest grade for ${name || "this colour"}`} value={range?.[1] ?? ""} scale={scale}
        onChange={(v) => onChange(v ? [range && at(range[0]) <= at(v) ? range[0] : v, v] : null)} />
    </div>
  );
}

function GymList({ gyms, onOpen }: { gyms: Gym[]; onOpen: (g: Gym) => void }) {
  return (
    <ul className="divide-y divide-line">
      {gyms.map((g) => (
        <li key={g.id}>
          <button type="button" onClick={() => onOpen(g)} className="flex min-h-19 w-full items-center gap-3 py-3 text-left">
            <span className="min-w-0 flex-1">
              <span className="line-clamp-3 text-lg [overflow-wrap:anywhere]">{g.name}</span>{" "}
              <span className="mt-1 flex flex-wrap items-center gap-1 text-meta text-ink-muted">
                {activeColours(g).map((c) => (
                  <GradeDot key={c.id} grade={c.name} colour={c.colour} size={12} />
                ))}
                <span className="ml-1">{activeColours(g).length === 1 ? "1 colour" : `${activeColours(g).length} colours`}</span>
              </span>
            </span>
            <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function GymEditor({ draft: start, onClose, onSaved, ref }: { draft: Draft; onClose: () => void; onSaved: () => void; ref: Ref<HTMLFormElement> }) {
  const [draft, setDraft] = useState<Draft>(start);
  const way = useFormBack({ dirty: JSON.stringify(draft) !== JSON.stringify(start), onClose });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = draft.colours.filter((c) => !c.archived);
  const archived = draft.colours.filter((c) => c.archived);
  const valid = draft.name.trim() !== "" && active.length > 0 && active.every((c) => c.name.trim() !== "");

  const setColours = (f: (cs: GymColour[]) => GymColour[]) =>
    setDraft((d) => ({ ...d, colours: [...f(d.colours.filter((c) => !c.archived)), ...d.colours.filter((c) => c.archived)] }));
  const change = (i: number, patch: Partial<GymColour>) => setColours((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const move = (i: number, by: number) =>
    setColours((cs) => {
      const out = [...cs];
      [out[i], out[i + by]] = [out[i + by], out[i]];
      return out;
    });
  // A colour that was saved may be used by climbs: archive it. A new one just goes.
  const remove = (i: number) =>
    setDraft((d) => {
      const live = d.colours.filter((c) => !c.archived);
      const gone = live[i];
      const rest = live.filter((_, j) => j !== i);
      const old = d.colours.filter((c) => c.archived);
      return { ...d, colours: [...rest, ...old, ...(gone.id ? [{ ...gone, archived: true }] : [])] };
    });

  async function save(extra?: { archived: boolean }) {
    setBusy(true);
    setError(null);
    const body: GymInput = {
      name: draft.name.trim(),
      range_system: draft.range_system,
      // New colours that were removed before saving have no id and are archived: drop them.
      colours: draft.colours
        .filter((c) => c.id !== null || !c.archived)
        .map((c) => ({ ...c, name: c.name.trim().toLowerCase() })),
    };
    try {
      if (draft.id === null) await createGym(body);
      else await updateGym(draft.id, { ...body, ...extra });
      way.close();
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the gym.");
      setBusy(false);
    }
  }

  return (
    <form
      ref={ref}
      tabIndex={-1}
      className="mx-auto flex max-w-content flex-col gap-6 pb-12 outline-none"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save();
      }}
    >
      <PageHeader
        title={draft.id === null ? "Add gym" : "Edit gym"}
        actions={
          <Button variant="text" onClick={way.cancel}>
            Cancel
          </Button>
        }
      />
      <div>
        <label htmlFor="gym-name" className={LABEL}>
          Name
        </label>
        <input id="gym-name" value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={FIELD} />
      </div>
      <div>
        <span className={LABEL}>Ranges in</span>
        <Segmented
          label="Ranges in"
          value={draft.range_system}
          // Ranges are stored as one index, so switching only changes the labels;
          // the backend converts saved ranges. Unsaved ones are cleared.
          onChange={(s) => setDraft({ ...draft, range_system: s, colours: draft.colours.map((c) => (c.id ? c : { ...c, range: null })) })}
          options={[
            { value: "v", label: "V-scale" },
            { value: "font", label: "Font" },
          ]}
        />
      </div>

      <fieldset className="min-w-0 border-t border-line-strong pt-3">
        <legend className="section-label float-left mb-2">Colours, easiest first</legend>
        {active.map((c, i) => (
          <div key={c.id ?? `new-${i}`} className="clear-both border-b border-line py-3">
            <div className="flex flex-wrap items-center gap-1">
              <span className="w-5 shrink-0 text-center text-meta text-ink-muted tabular-nums">{i + 1}</span>
              <label className="sr-only" htmlFor={`swatch-${i}`}>
                Swatch for colour {i + 1}
              </label>
              <span className="relative grid size-11 shrink-0 place-items-center">
                <GradeDot grade={c.name} colour={c.colour} size={26} />
                <select
                  id={`swatch-${i}`}
                  value={c.colour}
                  onChange={(e) => {
                    const p = PALETTE.find((x) => x.hex === e.target.value);
                    change(i, { colour: e.target.value, name: c.name || p?.name || "" });
                  }}
                  className="peer absolute inset-0 cursor-pointer opacity-0"
                >
                  {PALETTE.map((p) => (
                    <option key={p.hex} value={p.hex}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-md peer-focus-visible:ring-2 peer-focus-visible:ring-accent" />
              </span>
              <label className="sr-only" htmlFor={`colour-name-${i}`}>
                Name of colour {i + 1}
              </label>
              <input
                id={`colour-name-${i}`}
                value={c.name}
                maxLength={24}
                placeholder="Name"
                onChange={(e) => change(i, { name: e.target.value })}
                className={`${FIELD} flex-1 basis-24`}
              />
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${c.name || "colour"} up`} className={iconButton}>
                <ArrowUpIcon size={18} />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === active.length - 1}
                aria-label={`Move ${c.name || "colour"} down`}
                className={iconButton}
              >
                <ArrowDownIcon size={18} />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-2 pl-6">
              <Range name={c.name} range={c.range} system={draft.range_system} onChange={(range) => change(i, { range })} />
              <button type="button" onClick={() => remove(i)} disabled={active.length === 1} aria-label={c.id ? `Archive ${c.name}` : `Remove ${c.name || "colour"}`} className={iconButton}>
                <CloseIcon size={16} />
              </button>
            </div>
          </div>
        ))}
        <Button
          variant="outline"
          className="mt-4 w-full"
          onClick={() => setColours((cs) => [...cs, { id: null, name: "", colour: PALETTE[0].hex, range: null, archived: false }])}
          disabled={active.length >= 20}
        >
          <PlusIcon size={18} /> Add colour
        </Button>
      </fieldset>

      {archived.length > 0 && (
        <ul className="divide-y divide-line text-ink-muted">
          {archived.map((c) => (
            <li key={c.id} className="flex min-h-11 items-center gap-2">
              <GradeDot grade={c.name} colour={c.colour} size={12} />
              <span className="min-w-0 flex-1 capitalize [overflow-wrap:anywhere]">{c.name} · archived</span>
              <Button variant="text" onClick={() => setDraft((d) => ({ ...d, colours: d.colours.map((x) => (x === c ? { ...x, archived: false } : x)) }))}>
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}

      <p className="text-meta text-ink-muted">
        Ranges are approximate. They let a blue here be compared with a blue at another gym, a V4 outdoors or a 6B on the board.
      </p>
      {error && (
        <FormError>{error}</FormError>
      )}
      <Button type="submit" disabled={!valid || busy}>
        {busy ? "Saving…" : "Save gym"}
      </Button>
      {draft.id !== null && (
        <Button variant="text" onClick={() => save({ archived: !start.archived })} disabled={busy}>
          {start.archived ? "Restore gym" : "Archive gym"}
        </Button>
      )}
      {way.asking && <LeaveQuestion onLeave={way.close} onKeep={way.keep} />}
    </form>
  );
}

function RangeSelect({ label, value, scale, onChange }: { label: string; value: string; scale: string[]; onChange: (v: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${FIELD} flex-1`} {...SENSITIVE}>
      <option value="">–</option>
      {scale.map((g) => (
        <option key={g} value={g}>
          {g}
        </option>
      ))}
    </select>
  );
}
