import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ExercisesView } from "@/app/exercises/exercises-view";
import { TemplatesView } from "@/app/templates/templates-view";
import { SessionForm } from "@/components/session-form";
import type { Session, Template, TemplateField } from "@/lib/api";
import { checkValues } from "@/lib/form-values";
import {
  buildHistory,
  draftKey,
  pauseWorkout,
  resumeWorkout,
  savedWorkouts,
  writeDraft,
  fromValue,
  isRecord,
  lastWorkout,
  setLabel,
  startWorkout,
  suggested,
  tickProblem,
  toValue,
  type History,
} from "@/lib/sets";

// The workout screen: a log form with an exercises field opens a full-screen
// workout with a row per set, last time's numbers, a tick, Undo and a rest timer.

const FIELD: TemplateField = {
  key: "exercises",
  label: "Exercises",
  type: "exercises",
  required: true,
  load_unit: "kg",
  rpe: true,
  options: [
    { value: "bench_press", label: "Bench press" },
    { value: "lat_pulldown", label: "Lat pulldown" },
    { value: "squat", label: "Squat" },
    { value: "dips", label: "Dips", archived: true },
  ],
};

const PUSH: Template = { id: 4, name: "Push day", sport: "strength", core_fields: [], position: 0, archived: false, fields: [FIELD] };

// Last Thursday: a warm-up and two working sets of bench, one of pulldown.
const LAST: Pick<Session, "date" | "fields">[] = [
  {
    date: "2026-11-19",
    fields: [{ key: "exercises", label: "Exercises", type: "exercises", text: "", value: [{ exercise: "bench_press", sets: [{ reps: 10, load: 95 }] }] }],
  },
  {
    date: "2026-11-26",
    fields: [
      {
        key: "exercises",
        label: "Exercises",
        type: "exercises",
        text: "",
        value: [
          { exercise: "bench_press", sets: [{ reps: 10, load: 60, kind: "warmup" }, { reps: 8, load: 100, rpe: 8 }, { reps: 8, load: 100, rpe: 9 }] },
          { exercise: "lat_pulldown", sets: [{ reps: 12, load: 70 }] },
        ],
      },
    ],
  },
];

const api = vi.hoisted(() => ({
  getTemplates: vi.fn(),
  getGyms: vi.fn(),
  getSessions: vi.fn(),
  updateTemplate: vi.fn(),
  getExercises: vi.fn(),
  createExercise: vi.fn(),
  updateExercise: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

beforeAll(() => {
  // jsdom has no PointerEvent; a MouseEvent with a pointer id is enough for swipes.
  if (!("PointerEvent" in window)) {
    class PointerEvent extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "touch";
      }
    }
    Object.assign(window, { PointerEvent });
  }
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  api.getTemplates.mockResolvedValue({ templates: [PUSH], starters: [] });
  api.getGyms.mockResolvedValue({ gyms: [], last_gym_id: null });
  api.getSessions.mockResolvedValue(LAST);
  api.getExercises.mockResolvedValue({ exercises: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the workout's rules", () => {
  const history: History = buildHistory(LAST);

  it("keeps every exercise's sessions newest first", () => {
    expect(history.get("bench_press")!.map((h) => h.date)).toEqual(["2026-11-26", "2026-11-19"]);
  });

  it("starts with the log form's exercises and last time's set count and warm-ups", () => {
    const w = startWorkout(FIELD, history, 1000);
    expect(w.exercises.map((e) => e.exercise)).toEqual(["bench_press", "lat_pulldown", "squat"]); // archived Dips left out
    expect(w.exercises[0].sets.map((s) => s.kind)).toEqual(["warmup", null, null]);
    expect(w.exercises[1].sets).toHaveLength(1);
    expect(w.exercises[2].sets).toHaveLength(3); // never done: three
    expect(w.exercises[0].sets.map((_, i, all) => setLabel(all, i))).toEqual(["W", "1", "2"]);
  });

  it("suggests the typed value, else last time's, else the ticked row above", () => {
    const w = startWorkout(FIELD, history, 0);
    const bench = w.exercises[0];
    expect(suggested(bench, 1, history)).toEqual({ load: "100", reps: "8", rpe: "8" });
    bench.sets[1].load = "105";
    expect(suggested(bench, 1, history).load).toBe("105");
    const squat = w.exercises[2];
    expect(suggested(squat, 0, history)).toEqual({ load: "", reps: "", rpe: "" });
    squat.sets[0] = { ...squat.sets[0], load: "80", reps: "5", done: true };
    expect(suggested(squat, 1, history)).toEqual({ load: "80", reps: "5", rpe: "" });
  });

  it("needs reps to tick, and checks load and RPE", () => {
    expect(tickProblem({ load: "100", reps: "", rpe: "" }, FIELD)).toBe("Type the reps first");
    expect(tickProblem({ load: "100", reps: "8.5", rpe: "" }, FIELD)).toMatch(/whole number/);
    expect(tickProblem({ load: "100", reps: "8", rpe: "8.3" }, FIELD)).toMatch(/steps of 0.5/);
    expect(tickProblem({ load: "102,5", reps: "8", rpe: "8.5" }, FIELD)).toBeNull();
  });

  it("saves ticked sets only, in the backend's shape", () => {
    const w = startWorkout(FIELD, history, 0);
    w.exercises[0].sets[0] = { ...w.exercises[0].sets[0], load: "60", reps: "10", done: true };
    w.exercises[0].sets[1] = { ...w.exercises[0].sets[1], load: "102,5", reps: "8", rpe: "8.5", done: true };
    w.exercises[0].sets[2] = { ...w.exercises[0].sets[2], load: "100", reps: "8" }; // typed, not ticked
    const value = toValue(w, FIELD);
    expect(value).toEqual([{ exercise: "bench_press", sets: [{ reps: 10, load: 60, kind: "warmup" }, { reps: 8, load: 102.5, rpe: 8.5 }] }]);
    expect(checkValues(PUSH, { exercises: value })).toBeNull();
    expect(fromValue(value).exercises[0].sets.every((s) => s.done)).toBe(true);
  });

  it("calls a set a PR only when it beats every earlier one", () => {
    expect(isRecord(history, "bench_press", { load: "105", reps: "8", kind: null })).toBe(true);
    expect(isRecord(history, "bench_press", { load: "100", reps: "8", kind: null })).toBe(false);
    expect(isRecord(history, "bench_press", { load: "105", reps: "8", kind: "warmup" })).toBe(false);
    expect(isRecord(history, "squat", { load: "200", reps: "1", kind: null })).toBe(false); // a first time is no record
  });
});

async function openWorkout() {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(<SessionForm onSubmit={onSubmit} startWorkout />);
  // The strength log form with exercises is the Strength tile.
  fireEvent.click(await screen.findByRole("radio", { name: "Strength" }));
  const screenEl = await screen.findByTestId("workout-screen");
  return { onSubmit, workout: within(screenEl) };
}

describe("the workout screen in Log", () => {
  it("opens over the app when the log form is picked, with last time's numbers", async () => {
    const { workout } = await openWorkout();
    expect(workout.getByRole("heading", { name: "Push day" })).toBeInTheDocument();
    const set1 = workout.getByRole("group", { name: "Bench press, set 1" });
    expect(within(set1).getByRole("button", { name: "Use last time's 100 × 8" })).toBeInTheDocument();
    expect(within(set1).getByLabelText("Set 1, kg")).toHaveAttribute("placeholder", "100");
    expect(within(set1).getByLabelText("Set 1, reps")).toHaveAttribute("placeholder", "8");
    expect(within(set1).getByLabelText("Set 1, kg")).toHaveAttribute("data-sensitive");
    expect(workout.getByRole("group", { name: "Bench press, set W" })).toBeInTheDocument();
    expect(workout.queryByRole("region", { name: "Dips" })).toBeNull();
  });

  it("ticks a set with the suggested numbers, starts the rest timer and can undo", async () => {
    const { workout } = await openWorkout();
    const set1 = workout.getByRole("group", { name: "Bench press, set 1" });
    fireEvent.change(within(set1).getByLabelText("Set 1, kg"), { target: { value: "105" } });
    fireEvent.click(within(set1).getByRole("button", { name: "Tick set 1" }));
    expect(set1).toHaveAttribute("data-done");
    expect(within(set1).getByLabelText("Set 1, reps")).toHaveValue("8");
    expect(within(set1).getByText("PR")).toBeInTheDocument();
    expect(workout.getByRole("timer", { name: "Rest" })).toHaveTextContent("1:30");
    // The bar shrinks with a transform, never its width.
    expect(workout.getByTestId("rest-bar").style.transform).toBe("scaleX(1)");
    expect(workout.getByTestId("rest-bar").style.width).toBe("");
    expect(workout.getByRole("status")).toHaveTextContent("Bench press, set 1 logged");

    fireEvent.click(workout.getByRole("button", { name: "Undo" }));
    expect(workout.getByRole("group", { name: "Bench press, set 1" })).not.toHaveAttribute("data-done");
    expect(workout.queryByRole("timer")).toBeNull();
  });

  it("closes the rest timer's slot, gap included, so the Undo bar above it moves down instead of jumping", async () => {
    const { workout } = await openWorkout();
    const set1 = workout.getByRole("group", { name: "Bench press, set 1" });
    fireEvent.change(within(set1).getByLabelText("Set 1, kg"), { target: { value: "105" } });
    fireEvent.click(within(set1).getByRole("button", { name: "Tick set 1" }));
    const slot = workout.getByTestId("rest-slot");
    // It grows in from nothing, and the gap above the timer is inside it.
    expect(slot).toHaveClass("grid-rows-[1fr]", "starting:grid-rows-[0fr]", "transition-[grid-template-rows]");
    expect(within(slot).getByRole("timer").parentElement).toHaveClass("pt-2");
    expect(slot.parentElement!.className).not.toMatch(/\bgap-/);
    // Clipped only while it moves, so the timer's shadow shows once it's in.
    expect(slot.firstElementChild).toHaveClass("overflow-hidden");
    await waitFor(() => expect(slot.firstElementChild).not.toHaveClass("overflow-hidden"));

    // Skip the rest while Undo is still up: the slot closes under it.
    fireEvent.click(workout.getByRole("button", { name: "Skip" }));
    expect(workout.getByRole("status")).toHaveTextContent("Bench press, set 1 logged");
    expect(slot).toHaveClass("grid-rows-[0fr]");
    expect(slot.firstElementChild).toHaveClass("overflow-hidden");
    await waitFor(() => expect(slot).not.toBeInTheDocument());
    expect(workout.getByRole("status")).toBeInTheDocument();
  });

  it("slides the Undo bar and rest timer out before they go, hidden from assistive tech meanwhile", async () => {
    const { workout } = await openWorkout();
    const set1 = workout.getByRole("group", { name: "Bench press, set 1" });
    fireEvent.change(within(set1).getByLabelText("Set 1, kg"), { target: { value: "105" } });
    fireEvent.click(within(set1).getByRole("button", { name: "Tick set 1" }));
    const bar = workout.getByRole("status");
    const timer = workout.getByRole("timer", { name: "Rest" });
    // They rise in from below (@starting-style), transitioning `translate`,
    // the property Tailwind v4's translate-y-* sets.
    expect(bar).toHaveClass("starting:translate-y-2", "starting:opacity-0", "transition-[opacity,translate]");

    fireEvent.click(workout.getByRole("button", { name: "Undo" }));
    for (const el of [bar, timer]) {
      expect(el).toBeInTheDocument();
      expect(el).toHaveAttribute("data-leaving");
      expect(el).toHaveAttribute("aria-hidden", "true");
      expect(el).toHaveClass("translate-y-2", "opacity-0");
    }
    expect(workout.queryByRole("status")).toBeNull();
    await waitFor(() => expect(bar).not.toBeInTheDocument());
    expect(timer).not.toBeInTheDocument();
  });

  it("won't tick a set with no reps anywhere", async () => {
    const { workout } = await openWorkout();
    const squat = workout.getByRole("group", { name: "Squat, set 1" });
    fireEvent.click(within(squat).getByRole("button", { name: "Tick set 1" }));
    expect(squat).not.toHaveAttribute("data-done");
    expect(workout.getByRole("alert")).toHaveTextContent("Type the reps first");
  });

  it("removes and adds exercises from the log form, and sets by their type picker", async () => {
    const { workout } = await openWorkout();
    fireEvent.click(workout.getByRole("button", { name: "Remove Squat" }));
    expect(workout.queryByRole("region", { name: "Squat" })).toBeNull();
    fireEvent.click(workout.getByRole("button", { name: "Add exercise" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add exercises" }));
    expect(sheet.getByRole("button", { name: /Bench press/ })).toBeDisabled(); // already in
    expect(sheet.queryByRole("button", { name: /Dips/ })).toBeNull(); // archived
    // The search narrows the list, accents and case aside.
    fireEvent.change(sheet.getByRole("searchbox", { name: "Search exercises" }), { target: { value: "SQU" } });
    expect(sheet.getAllByRole("button", { name: /Squat|Lat pulldown|Bench press/ }).map((b) => b.textContent)).toEqual(["Squat"]);
    fireEvent.click(sheet.getByRole("button", { name: "Squat" }));
    expect(workout.getByRole("region", { name: "Squat" })).toBeInTheDocument();
    expect(sheet.getByRole("searchbox")).toHaveValue(""); // ready for the next one

    fireEvent.change(workout.getByLabelText("Set W type"), { target: { value: "remove" } });
    expect(workout.queryByRole("group", { name: "Bench press, set W" })).toBeNull();
    fireEvent.change(workout.getAllByLabelText("Set 2 type")[0], { target: { value: "drop" } });
    expect(workout.getByRole("group", { name: "Bench press, set D" })).toBeInTheDocument();
  });

  it("shows earlier sets without leaving the workout", async () => {
    const { workout } = await openWorkout();
    fireEvent.click(workout.getByRole("button", { name: "Earlier sets of Bench press" }));
    const sheet = screen.getByRole("dialog", { name: "Bench press" });
    expect(within(sheet).getByText("W 60 × 10, 100 × 8 @8, 100 × 8 @9 kg")).toBeInTheDocument();
    expect(within(sheet).getByText("95 × 10 kg")).toBeInTheDocument();
    expect(screen.getByTestId("workout-screen")).toBeInTheDocument();
  });

  it("finishes with the ticked sets, fills in the duration and logs them", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { workout, onSubmit } = await openWorkout();
    for (const name of ["Bench press, set W", "Bench press, set 1"]) {
      fireEvent.click(within(workout.getByRole("group", { name })).getByRole("button", { name: /^Tick set/ }));
    }
    act(() => {
      vi.advanceTimersByTime(42 * 60_000);
    });
    fireEvent.click(workout.getByRole("button", { name: "Finish" }));
    // Unticked sets are named before they are dropped.
    expect(workout.getByRole("alert")).toHaveTextContent("5 sets aren't ticked. They won't be saved.");
    fireEvent.click(workout.getByRole("button", { name: "Finish anyway" }));
    expect(screen.queryByTestId("workout-screen")).toBeNull();
    expect(screen.getByLabelText("Duration (min)")).toHaveValue(42);
    expect(screen.getByText("2 sets · top 100 kg")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Log session" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      template_id: 4,
      duration_min: 42,
      values: { exercises: [{ exercise: "bench_press", sets: [{ reps: 10, load: 60, kind: "warmup" }, { reps: 8, load: 100, rpe: 8 }] }] },
    });
    expect(localStorage.getItem(draftKey(4))).toBeNull();
  });

  it("hides and resumes, and picks a workout up again after a reload", async () => {
    const first = await openWorkout();
    fireEvent.click(within(first.workout.getByRole("group", { name: "Bench press, set 1" })).getByRole("button", { name: "Tick set 1" }));
    fireEvent.click(first.workout.getByRole("button", { name: "Hide workout" }));
    expect(screen.getByText("1 of 7 sets ticked")).toBeInTheDocument();
    expect(localStorage.getItem(draftKey(4))).toContain("bench_press");

    // Safari drops the page: the same log form brings the workout back.
    document.body.innerHTML = "";
    const again = await openWorkout();
    expect(again.workout.getByText("Picked up where you left off.")).toBeInTheDocument();
    expect(again.workout.getByRole("group", { name: "Bench press, set 1" })).toHaveAttribute("data-done");
  });
});

describe("exercises in the log form editor", () => {
  it("adds an exercises field with a list, load and RPE", async () => {
    api.updateTemplate.mockResolvedValue(PUSH);
    api.getTemplates.mockResolvedValue({ templates: [{ ...PUSH, fields: [] }], starters: [] });
    render(<TemplatesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Push day/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.click(screen.getByRole("button", { name: /^Exercises/ }));
    fireEvent.change(screen.getByLabelText("Exercise 1"), { target: { value: "Bench press" } });
    fireEvent.click(screen.getByRole("button", { name: "Add exercise" }));
    fireEvent.change(screen.getByLabelText("Exercise 2"), { target: { value: "Lat pulldown" } });
    fireEvent.click(screen.getByLabelText("Log RPE for each set"));
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(api.updateTemplate).toHaveBeenCalled());
    expect(api.updateTemplate.mock.calls[0][1].fields[0]).toMatchObject({
      type: "exercises",
      label: "Exercises",
      load_unit: "kg",
      rpe: true,
      options: [{ label: "Bench press" }, { label: "Lat pulldown" }],
    });
  });
});

describe("picking what you did, and exercises from the search", () => {
  const OTHERS: Template[] = [
    { ...PUSH, id: 5, name: "Fingerboard", sport: "other", fields: [] },
    { ...PUSH, id: 6, name: "Intervals", sport: "running", fields: [] },
  ];

  it("offers Run, Climb and Strength, with the other log forms as chips and no second Strength", async () => {
    api.getTemplates.mockResolvedValue({ templates: [PUSH, ...OTHERS], starters: [] });
    render(<SessionForm onSubmit={vi.fn()} />);
    await screen.findByRole("radio", { name: "Fingerboard" });
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual(["Run", "Climb", "Strength", "Fingerboard", "Intervals"]);
    expect(screen.queryByRole("radio", { name: "Other" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Push day" })).toBeNull(); // it is the Strength tile
  });

  it("keeps the built-in Strength, with a pointer to exercises, when no log form has them", async () => {
    api.getTemplates.mockResolvedValue({ templates: OTHERS, starters: [] });
    render(<SessionForm onSubmit={vi.fn()} />);
    fireEvent.click(await screen.findByRole("radio", { name: "Strength" }));
    expect(screen.getByRole("link", { name: "Add an Exercises field to a strength log form" })).toHaveAttribute("href", "/templates");
    expect(screen.queryByTestId("workout-screen")).toBeNull();
  });

  it("makes a new exercise from the search, saves it to the log form and adds it", async () => {
    const saved: Template = { ...PUSH, fields: [{ ...FIELD, options: [...FIELD.options!, { value: "incline_db_press", label: "Incline DB press" }] }] };
    api.updateTemplate.mockResolvedValue(saved);
    const { workout } = await openWorkout();
    fireEvent.click(workout.getByRole("button", { name: "Add exercise" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add exercises" }));
    fireEvent.change(sheet.getByRole("searchbox"), { target: { value: "Incline DB press" } });
    expect(sheet.queryByRole("button", { name: /^Make “Bench/ })).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Make “Incline DB press”" }));
    await waitFor(() => expect(workout.getByRole("region", { name: "Incline DB press" })).toBeInTheDocument());
    const [id, change] = api.updateTemplate.mock.calls[0];
    expect(id).toBe(4);
    expect(change.fields[0].options.at(-1)).toEqual({ label: "Incline DB press" });
    expect(change.fields[0].options[0]).toMatchObject({ value: "bench_press" }); // the others keep their keys
    // An exact name that exists is added, not made twice.
    fireEvent.change(sheet.getByRole("searchbox"), { target: { value: "squat" } });
    expect(sheet.queryByRole("button", { name: /^Make/ })).toBeNull();
  });

  it("says so when the new exercise can't be saved", async () => {
    api.updateTemplate.mockRejectedValue(new Error("offline"));
    const { workout } = await openWorkout();
    fireEvent.click(workout.getByRole("button", { name: "Add exercise" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add exercises" }));
    fireEvent.change(sheet.getByRole("searchbox"), { target: { value: "Dragon flag" } });
    fireEvent.click(sheet.getByRole("button", { name: "Make “Dragon flag”" }));
    expect(await sheet.findByRole("alert")).toHaveTextContent("Couldn't save the exercise");
  });

  it("starts with the last workout's exercises, or the search when the list is long", () => {
    const history = buildHistory(LAST);
    const sessions = [{ template_id: 4, fields: [{ key: "exercises", label: "", type: "exercises" as const, text: "", value: [{ exercise: "squat", sets: [{ reps: 5 }] }, { exercise: "bench_press", sets: [{ reps: 5 }] }] }] }];
    expect(lastWorkout(sessions, 4)).toEqual(["squat", "bench_press"]);
    expect(lastWorkout(sessions, 9)).toEqual([]);
    expect(startWorkout(FIELD, history, 0, ["squat", "bench_press", "dips"]).exercises.map((e) => e.exercise)).toEqual(["squat", "bench_press"]);
    const library = { options: Array.from({ length: 12 }, (_, i) => ({ value: `e${i}`, label: `E${i}` })) };
    expect(startWorkout(library, history, 0).exercises).toEqual([]);
  });
});

describe("a quick tap on Strength", () => {
  it("becomes the workout form once the log forms arrive", async () => {
    let arrive!: (v: unknown) => void;
    api.getTemplates.mockReturnValue(new Promise((r) => (arrive = r)));
    render(<SessionForm onSubmit={vi.fn()} startWorkout />);
    fireEvent.click(screen.getByRole("radio", { name: "Strength" }));
    await act(async () => arrive({ templates: [PUSH], starters: [] }));
    expect(await screen.findByTestId("workout-screen")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Strength" })).toHaveAttribute("aria-checked", "true");
  });

  it("also when the tap lands between the answer and the redraw", async () => {
    let arrive!: (v: unknown) => void;
    api.getTemplates.mockReturnValue(new Promise((r) => (arrive = r)));
    render(<SessionForm onSubmit={vi.fn()} startWorkout />);
    await act(async () => {
      arrive({ templates: [PUSH], starters: [] });
      for (let i = 0; i < 5; i++) await Promise.resolve(); // the forms are stored, not drawn yet
      fireEvent.click(screen.getByRole("radio", { name: "Strength" }));
    });
    expect(await screen.findByTestId("workout-screen")).toBeInTheDocument();
  });
});

describe("removing a set added by mistake", () => {
  it("takes the last set back with − Set, and Undo brings it back", async () => {
    const { workout } = await openWorkout();
    const bench = within(workout.getByRole("region", { name: "Bench press" }));
    fireEvent.click(bench.getByRole("button", { name: "Add set" }));
    expect(bench.getAllByRole("group")).toHaveLength(4);
    fireEvent.click(bench.getByRole("button", { name: "Remove the last set of Bench press" }));
    expect(bench.getAllByRole("group")).toHaveLength(3);
    expect(workout.getByRole("status")).toHaveTextContent("Set 3 of Bench press removed");
    fireEvent.click(workout.getByRole("button", { name: "Undo" }));
    expect(bench.getAllByRole("group")).toHaveLength(4);
  });

  describe("swiping a set away", () => {
    /** Swipe the set row `to` px sideways over `ms` milliseconds. */
    const swipe = (row: HTMLElement, to: number, ms: number) => {
      const el = row.parentElement!;
      const now = vi.spyOn(performance, "now");
      try {
        now.mockReturnValue(1_000);
        fireEvent.pointerDown(el, { pointerId: 1, clientX: 300, clientY: 100, button: 0 });
        fireEvent.pointerMove(el, { pointerId: 1, clientX: 300 + to / 2, clientY: 102 });
        fireEvent.pointerMove(el, { pointerId: 1, clientX: 300 + to, clientY: 102 });
        now.mockReturnValue(1_000 + ms);
        fireEvent.pointerUp(el, { pointerId: 1, clientX: 300 + to, clientY: 102 });
      } finally {
        now.mockRestore();
      }
    };
    const setRow = (workout: ReturnType<typeof within>) => workout.getByRole("group", { name: "Bench press, set 1" });

    it("keeps a set swiped a little, slowly, and springs it back", async () => {
      const { workout } = await openWorkout();
      const bench = within(workout.getByRole("region", { name: "Bench press" }));
      swipe(setRow(workout), -40, 1_000);
      expect(bench.getAllByRole("group")).toHaveLength(3);
      expect(setRow(workout).parentElement!.style.transform).toBe("");
    });

    it("shows Undo on release, slides the set out while its gap closes, and removes it at 280 ms", async () => {
      const { workout } = await openWorkout();
      const bench = within(workout.getByRole("region", { name: "Bench press" }));
      const row = setRow(workout);
      vi.useFakeTimers();
      try {
        swipe(row, -200, 1_000);
        // Undo at once, while the row is still there sliding out.
        expect(workout.getByRole("status")).toHaveTextContent("Set 1 of Bench press removed");
        expect(bench.getAllByRole("group")).toHaveLength(3);
        expect(row.parentElement!.style.transform).toBe("translateX(-100%)");
        expect(row.closest("[data-swipe]")).toHaveAttribute("data-swipe", "out");

        // 120 ms in, the gap starts closing while the slide finishes.
        act(() => vi.advanceTimersByTime(120));
        expect(row.closest("[data-swipe]")).toHaveAttribute("data-swipe", "collapse");
        act(() => vi.advanceTimersByTime(159));
        expect(bench.getAllByRole("group")).toHaveLength(3);
        act(() => vi.advanceTimersByTime(1));
        expect(bench.getAllByRole("group")).toHaveLength(2);
        expect(workout.getByRole("status")).toHaveTextContent("Set 1 of Bench press removed");
      } finally {
        vi.useRealTimers();
      }
      // Undo after the removal brings the set back.
      fireEvent.click(workout.getByRole("button", { name: "Undo" }));
      expect(bench.getAllByRole("group")).toHaveLength(3);
    });

    it("cancels the removal when Undo is tapped while the set is still sliding out", async () => {
      const { workout } = await openWorkout();
      const bench = within(workout.getByRole("region", { name: "Bench press" }));
      vi.useFakeTimers();
      try {
        swipe(setRow(workout), -200, 1_000);
        act(() => vi.advanceTimersByTime(60));
        fireEvent.click(workout.getByRole("button", { name: "Undo" }));
        act(() => vi.advanceTimersByTime(500));
        expect(bench.getAllByRole("group")).toHaveLength(3);
        // A fresh row in its place, not one stuck off to the side.
        const row = setRow(workout);
        expect(row.closest("[data-swipe]")).toHaveAttribute("data-swipe", "idle");
        expect(row.parentElement!.style.transform).toBe("");
      } finally {
        vi.useRealTimers();
      }
    });

    it("removes a set flicked quickly, however short the swipe", async () => {
      const { workout } = await openWorkout();
      const bench = within(workout.getByRole("region", { name: "Bench press" }));
      swipe(setRow(workout), -40, 100); // 0.4 px/ms
      await waitFor(() => expect(bench.getAllByRole("group")).toHaveLength(2));
    });

    it("with reduced motion, fades a removed set where the finger left it instead of sliding it out", async () => {
      const reduce = (query: string) =>
        ({ matches: query.includes("reduced-motion"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
      vi.stubGlobal("matchMedia", reduce);
      try {
        const { workout } = await openWorkout();
        const bench = within(workout.getByRole("region", { name: "Bench press" }));
        const row = setRow(workout);
        swipe(row, -200, 1_000);
        expect(row.parentElement!.style.transform).toBe("translateX(-200px)");
        expect(row.parentElement).toHaveClass("motion-fade", "motion-reduce:opacity-0");
        await waitFor(() => expect(bench.getAllByRole("group")).toHaveLength(2));
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("doesn't count a twitch as a flick", async () => {
      const { workout } = await openWorkout();
      const bench = within(workout.getByRole("region", { name: "Bench press" }));
      swipe(setRow(workout), -16, 10);
      expect(bench.getAllByRole("group")).toHaveLength(3);
    });
  });
});

describe("saving a workout for later", () => {
  it("stops the clock while it is put aside", () => {
    const w = { startedAt: 1_000, exercises: [] };
    const paused = pauseWorkout(w, 61_000);
    expect(paused.pausedAt).toBe(61_000);
    // An hour away doesn't count: the workout started an hour later, as it were.
    expect(resumeWorkout(paused, 3_661_000)).toEqual({ startedAt: 3_601_000, exercises: [], pausedAt: null });
  });

  it("keeps a saved workout for 7 days, a hidden one for 12 hours", () => {
    const day = 24 * 3600_000;
    writeDraft(4, pauseWorkout(startWorkout(FIELD, new Map(), 1), 1), 1);
    expect(savedWorkouts(6 * day)).toEqual([{ templateId: 4, done: 0, total: 9, pausedAt: 1 }]);
    expect(savedWorkouts(8 * day)).toEqual([]);
    writeDraft(4, startWorkout(FIELD, new Map(), 1), 1); // hidden, not saved
    expect(savedWorkouts(3600_000)).toEqual([]);
  });

  it("saves from the workout, offers it at the top of Log and resumes it", async () => {
    const first = await openWorkout();
    fireEvent.click(within(first.workout.getByRole("group", { name: "Bench press, set 1" })).getByRole("button", { name: "Tick set 1" }));
    fireEvent.click(first.workout.getByRole("button", { name: "Save" }));
    expect(screen.queryByTestId("workout-screen")).toBeNull();
    expect(screen.getByText("Workout saved.")).toBeInTheDocument();
    expect(screen.getByText(/The clock is stopped/)).toBeInTheDocument();

    // Later: Log offers the saved workout before anything is picked.
    document.body.innerHTML = "";
    render(<SessionForm onSubmit={vi.fn()} startWorkout />);
    const offer = (await screen.findByText("Saved workout: Push day.")).closest("[role=status]") as HTMLElement;
    expect(offer).toHaveTextContent("Saved workout: Push day. 1 of 7 sets ticked");
    fireEvent.click(within(offer).getByRole("button", { name: "Resume" }));
    const workout = within(await screen.findByTestId("workout-screen"));
    expect(workout.getByRole("group", { name: "Bench press, set 1" })).toHaveAttribute("data-done");
  });
});

describe("exercises from the library in the search", () => {
  it("lists the library's other exercises and links one to the log form when picked", async () => {
    api.getExercises.mockResolvedValue({
      exercises: [
        { id: 7, value: "ex_7", name: "Hip thrust", archived: false, template_ids: [] },
        { id: 8, value: "ex_8", name: "Old move", archived: true, template_ids: [] },
      ],
    });
    api.updateTemplate.mockResolvedValue({ ...PUSH, fields: [{ ...FIELD, options: [...FIELD.options!, { value: "ex_7", label: "Hip thrust" }] }] });
    const { workout } = await openWorkout();
    fireEvent.click(workout.getByRole("button", { name: "Add exercise" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add exercises" }));
    await sheet.findByRole("button", { name: "Hip thrust, add it to this log form" });
    expect(sheet.queryByRole("button", { name: /Old move/ })).toBeNull();
    fireEvent.change(sheet.getByRole("searchbox"), { target: { value: "hip thrust" } });
    expect(sheet.queryByRole("button", { name: /^Make/ })).toBeNull(); // it exists already
    fireEvent.click(sheet.getByRole("button", { name: "Hip thrust, add it to this log form" }));
    await waitFor(() => expect(workout.getByRole("region", { name: "Hip thrust" })).toBeInTheDocument());
    expect(api.updateTemplate.mock.calls[0][1].fields[0].options.at(-1)).toEqual({ label: "Hip thrust" });
  });
});

describe("the Exercises page", () => {
  const SQUAT = { id: 1, value: "ex_1", name: "Squat", archived: false, template_ids: [4] };

  it("lists exercises with their log forms and makes a new one linked to forms", async () => {
    api.getExercises.mockResolvedValue({ exercises: [SQUAT, { ...SQUAT, id: 2, value: "ex_2", name: "Plank", template_ids: [] }] });
    api.createExercise.mockResolvedValue({ id: 3, value: "ex_3", name: "Hip thrust", archived: false, template_ids: [4] });
    render(<ExercisesView />);
    expect(await screen.findByText("Push day")).toBeInTheDocument(); // Squat's form
    expect(screen.getByText("Not in a log form yet")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search exercises" }), { target: { value: "Hip thrust" } });
    fireEvent.click(screen.getByRole("button", { name: "Make “Hip thrust”" }));
    const sheet = within(screen.getByRole("dialog", { name: "New exercise" }));
    expect(sheet.getByDisplayValue("Hip thrust")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("checkbox", { name: "Push day" }));
    fireEvent.click(sheet.getByRole("button", { name: "Make exercise" }));
    await waitFor(() => expect(api.createExercise).toHaveBeenCalledWith({ name: "Hip thrust", template_ids: [4] }));
  });

  it("renames, relinks and archives an exercise", async () => {
    api.getExercises.mockResolvedValue({ exercises: [SQUAT] });
    api.updateExercise.mockResolvedValue({ ...SQUAT, name: "Back squat", template_ids: [] });
    render(<ExercisesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Squat/ }));
    const sheet = within(screen.getByRole("dialog", { name: "Edit exercise" }));
    fireEvent.change(sheet.getByDisplayValue("Squat"), { target: { value: "Back squat" } });
    fireEvent.click(sheet.getByRole("checkbox", { name: "Push day" }));
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateExercise).toHaveBeenCalledWith(1, { name: "Back squat", template_ids: [] }));
    expect(await screen.findByText("Back squat")).toBeInTheDocument();

    api.updateExercise.mockResolvedValue({ ...SQUAT, name: "Back squat", archived: true, template_ids: [] });
    fireEvent.click(screen.getByRole("button", { name: /^Back squat/ }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Edit exercise" })).getByRole("button", { name: "Archive exercise" }));
    await waitFor(() => expect(api.updateExercise).toHaveBeenLastCalledWith(1, { archived: true }));
    expect(await screen.findByRole("button", { name: "Archived (1)" })).toBeInTheDocument();
  });
});
