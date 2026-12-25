// C3: the type rule of an answer (lib/answer-lead.ts). Only the size of the
// first sentence changes: never a word, a mark or the order.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { answerLead } from "@/lib/answer-lead";
import { Markdown } from "@/lib/markdown";
import recorded from "@/lib/demo/data/answers.json";

const cite = (id: string) => <button>{id}</button>;
const textOf = (text: string, lead: boolean) => {
  const { container, unmount } = render(<Markdown text={text} cite={cite} lead={lead} />);
  const out = container.textContent;
  unmount();
  return out;
};

const ANSWERS = [
  "2 weeks before the race. Cut your distance by about half.",
  "13 s faster per km than a month ago. Your weekly distance is flat.",
  "**13 s** faster per km than a month ago.\n\n- Pace: 5:48\n- Before: 6:01",
  "5:48 per km over the last 14 days. That is faster.",
  "75% of the purple ones were sent. It was 31%. [[bell-2023:c1]]",
  "1,200 m of climbing this week.",
  "Two weeks. [[bosquet-2007:c1]] Keep the pace.",
  "Yes in most areas, but not on every measure.\n\n**Running** (last 14 days):\n- Pace is faster",
  "**Take Sunday off.** Then run on Monday.\nThe long run moves.",
  "41 to 60% less running went with the best results. Two weeks is enough.",
  "24 December is your long run. Rest the day before.",
  "2026 was a good year. You ran more.",
  "4th week is lighter. Rest.",
  "Run 8 km. approx. 48 min at effort 4.",
  "Here is your week:\n- Monday: rest",
  "1. Rest\n2. Run",
  "- One\n- Two",
  "# A heading\nThen text. And more.",
  "OK",
  "",
  "A long first sentence that goes on and on about the plan, the weeks, the load and the race. Then a short one.",
  "Week 2 follows the rule (L1b, P29). It is lighter.",
  "What **is*** this. Odd marks.",
  "8km is enough. Rest after.",
  "1 h 45 min of training this week. Good.",
  "1 000 m of climbing this week.",
  "2 weeks of knee pain. See a physio.",
];

describe("the words", () => {
  it.each([...ANSWERS, ...recorded.answers.map((a) => a.responses[0].reply)])("stay the same, in the same order: %s", (text) => {
    expect(textOf(text, true)).toBe(textOf(text, false));
  });
});

describe("what leads", () => {
  it("is a number at the start, with a short unit, and the rest of its sentence under it", () => {
    expect(answerLead("2 weeks before the race. Cut it.")).toEqual({ kind: "number", value: "2", caption: "weeks before the race.", rest: " Cut it." });
    expect(answerLead("13 s faster per km. Good.")).toEqual({ kind: "number", value: "13", unit: "s", caption: "faster per km.", rest: " Good." });
    expect(answerLead("75% were sent.")).toEqual({ kind: "number", value: "75%", caption: "were sent.", rest: "" });
    expect(answerLead("**5:48** per km. Good.")).toMatchObject({ value: "5:48", caption: "per km." });
    expect(answerLead("5 km in 30 min. Good.")).toMatchObject({ value: "5", unit: "km", caption: "in 30 min." });
    expect(answerLead("30.5 km this week. Flat.")).toMatchObject({ value: "30.5", unit: "km", caption: "this week." });
  });

  it("is a short first sentence when no number starts it, with its sources", () => {
    expect(answerLead("Yes, you are. More text here.")).toEqual({ kind: "sentence", text: "Yes, you are.", rest: " More text here." });
    expect(answerLead("Two weeks. [[a-2020:c1]] More.")).toMatchObject({ kind: "sentence", text: "Two weeks. [[a-2020:c1]]", rest: " More." });
  });

  it.each([
    ["a range", "41 to 60% less running."],
    ["a range with a dash", "41-60% less running went with the best results that anyone has seen."],
    ["a date", "24 December is your long run."],
    ["a year", "2026 was a good year."],
    ["an ordinal", "4th week is lighter."],
    ["two amounts", "3 x 10 minutes at tempo."],
    ["a fraction", "2 of 4 sessions are done."],
    ["a time in two units", "1 h 45 min of training this week."],
    ["a time in two words", "2 hours 30 minutes of running this week."],
    ["a number with a space in it", "1 000 m of climbing this week."],
    ["a share", "9 in 10 of your runs were easy."],
    ["a share in words", "1 in three of your runs was hard."],
    ["a percentage with a space", "10 % more than last week."],
    ["a percentage in words", "10 percent more than last week."],
  ])("is never a number that is only a part of %s", (_, text) => {
    expect(answerLead(text)?.kind).not.toBe("number");
  });

  it.each(["2 weeks of knee pain is a reason to see a physio.", "3 days with a sore finger. Rest it.", "6 weeks after an injury. Start slow."])(
    "is nothing large for a number about pain or an injury: %s",
    (text) => expect(answerLead(text)).toBeNull(),
  );

  it("never picks a number from inside the text", () => {
    expect(answerLead("You ran 30 km. That is 5 more.")).toMatchObject({ kind: "sentence", text: "You ran 30 km." });
  });

  it("is nothing for a long first sentence, a list, a heading or the line before a list", () => {
    for (const text of ["A long first sentence that goes on and on about the plan, the weeks and the race. Short.", "- One\n- Two", "1. Rest", "# Head\nText.", "Here is your week:\n- Rest", "", "Odd ** marks. More."]) {
      expect(answerLead(text), text).toBeNull();
    }
  });

  it("does not end a sentence at an abbreviation or a decimal", () => {
    expect(answerLead("Run approx. 48 min. Then rest.")).toMatchObject({ text: "Run approx. 48 min." });
    expect(answerLead("Pace is 5.80 now. Good.")).toMatchObject({ text: "Pace is 5.80 now." });
  });
});

describe("on the screen", () => {
  it("draws the number large and thin, and marks it for the eye", () => {
    render(<Markdown text="2 weeks before the race. Cut it." cite={cite} lead />);
    const number = screen.getByText("2");
    expect(number.closest("[data-big-number]")).not.toBeNull();
    expect(number).toHaveAttribute("data-large");
    expect(screen.queryByRole("heading")).toBeNull(); // an answer is no page of its own
  });

  it("keeps a source in the first sentence as a button", () => {
    render(<Markdown text="Two weeks. [[a-2020:c1]] More." cite={cite} lead />);
    expect(screen.getByTestId("answer-lead")).toContainElement(screen.getByRole("button", { name: "a-2020:c1" }));
  });
});
