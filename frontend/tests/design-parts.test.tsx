// The shared parts of the design (DESIGN.md, "Shared parts"): what each one says
// to a screen reader, and how a finger and the keys use it. How they look, and
// that they fit, is measured in a browser (e2e/layout/parts.layout.ts).
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Bars, type Bar } from "@/components/bars";
import { BigNumber, BigTitle, widthInEm } from "@/components/big-number";
import { DayLine } from "@/components/day-line";
import { DotSlider } from "@/components/dot-slider";
import { LineSection } from "@/components/line-section";
import { Moment } from "@/components/moment";
import { PageHeader } from "@/components/page-header";
import { SportMark } from "@/components/sport-mark";
import { DISCREET_KEY } from "@/lib/discreet";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

/** jsdom has no layout: give an element a box, so a tap lands somewhere. */
const box = (el: Element, width: number) => {
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 48, width, height: 48, x: 0, y: 0, toJSON: () => ({}) });
};

describe("BigNumber", () => {
  it("reads as value, unit and caption, and hides the number in discreet mode", () => {
    render(<BigNumber as="h1" value="21.1" unit="km" caption="Thursday 24 December" />);
    const h = screen.getByRole("heading", { level: 1, name: "21.1 km Thursday 24 December" });
    expect(h.querySelector("[data-sensitive]")).toHaveTextContent("21.1 km");
  });

  it("asks for less room for a point or a space than for a digit, so the size follows the value", () => {
    expect(widthInEm("21.1")).toBeLessThan(widthInEm("2111"));
    expect(widthInEm("12 450")).toBeGreaterThan(widthInEm("1:51"));
  });

  it("has a title in words for a page without a number", () => {
    render(<BigTitle>Rest day</BigTitle>);
    expect(screen.getByRole("heading", { level: 1, name: "Rest day" })).toHaveClass("font-light");
  });
});

describe("LineSection", () => {
  it("is a region named by its label, with the label left or above", () => {
    render(
      <>
        <LineSection label="Load" side>
          <p>240</p>
        </LineSection>
        <LineSection label="This week" aside="9 km">
          <p>Days</p>
        </LineSection>
      </>,
    );
    expect(within(screen.getByRole("region", { name: "Load" })).getByRole("heading", { level: 2, name: "Load" })).toHaveClass("section-label");
    expect(screen.getByRole("region", { name: "This week" })).toHaveTextContent("9 km");
  });
});

describe("DayLine and SportMark", () => {
  const day = { weekday: "Mon", date: "21", name: "Monday 21 December" };

  it("says day, name, state, note and number, and is one link", () => {
    render(
      <ul>
        <DayLine day={day} sport="running" name="Easy run" note="Easy pace" value="6.2" unit="km" done href="/sessions" />
      </ul>,
    );
    expect(screen.getByRole("link").textContent).toMatch(/Monday 21 December: .*Easy run, done.*Easy pace.*6\.2 km/);
  });

  it("is a button when it opens something here, and plain text when it does nothing", () => {
    const open = vi.fn();
    render(
      <ul>
        <DayLine day={day} sport="climbing" name="Boulder" done={false} today onClick={open} />
        <DayLine day={null} sport="other" name="Mobility" done={false} />
      </ul>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Today, Monday 21 December:.*Boulder.*planned/ }));
    expect(open).toHaveBeenCalledOnce();
    expect(within(screen.getAllByRole("listitem")[1]).queryByRole("button")).toBeNull();
  });

  it("marks each sport with its own shape, filled when done", () => {
    const { container } = render(
      <>
        <SportMark sport="running" done />
        <SportMark sport="climbing" done={false} />
        <SportMark sport="strength" done />
        <SportMark sport="other" done />
      </>,
    );
    const marks = [...container.querySelectorAll("[data-mark]")];
    expect(marks.map((m) => m.getAttribute("data-mark"))).toEqual(["circle", "square", "diamond", "dot"]);
    expect(marks.map((m) => m.hasAttribute("data-done"))).toEqual([true, false, true, true]);
    for (const m of marks) expect(m).toHaveAttribute("aria-hidden", "true");
  });
});

describe("Bars", () => {
  const bars: Bar[] = [
    { key: "a", label: "7 Dec", name: "week of 7 December", value: 18, text: "18" },
    { key: "b", label: "14 Dec", name: "week of 14 December", value: 21.1, text: "21.1" },
    { key: "c", label: "21 Dec", name: "week of 21 December", value: 9, text: "9", plan: { value: 24, text: "24" } },
    { key: "d", label: "28 Dec", name: "week of 28 December", value: 0, text: "0", plan: { value: 26, text: "26" } },
  ];
  function Chart() {
    const [chosen, choose] = useState(1);
    return <Bars label="Kilometres a week" bars={bars} chosen={chosen} onChoose={choose} unit="km" />;
  }

  it("is one slider that says the chosen bar, with every bar in a table", () => {
    render(<Chart />);
    expect(screen.getByRole("slider", { name: "Kilometres a week" })).toHaveAttribute("aria-valuetext", "week of 14 December: 21.1 km");
    const rows = within(screen.getByRole("table", { name: "Kilometres a week" })).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual(["week of 7 December18 km", "week of 14 December21.1 km", "week of 21 December9 km, of 24 planned", "week of 28 December26 km, planned"]);
  });

  it("moves with the slider's keys and with a tap on a column, and shows the number above", () => {
    const { container } = render(<Chart />);
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: "0" } }); // what an arrow key does
    expect(container.querySelector("[data-big-number]")).toHaveTextContent("18 km week of 7 December");
    box(slider, 300);
    fireEvent.click(slider, { clientX: 290, detail: 1 });
    expect(slider).toHaveAttribute("aria-valuetext", "week of 28 December: 26 km, planned");
    expect(container.querySelectorAll('[data-bar="chosen"]')).toHaveLength(1);
  });

  it("in discreet mode shows its numbers on the first tap, and chooses on the next", () => {
    localStorage.setItem(DISCREET_KEY, "on");
    const { container } = render(
      <>
        <PageHeader title="Week" />
        <Chart />
      </>,
    );
    const slider = screen.getByRole("slider");
    box(slider, 400);
    /** What a browser sends: the range moves on the press, before the click. */
    const tap = (value: string) => {
      fireEvent.pointerDown(slider);
      fireEvent.change(slider, { target: { value } });
      fireEvent.click(slider, { clientX: 50, detail: 1 });
    };
    tap("0");
    expect(container.querySelector("[data-revealed]")).toContainElement(slider);
    expect(slider).toHaveValue("1");
    tap("0");
    expect(slider).toHaveValue("0");
    localStorage.clear();
    document.documentElement.removeAttribute("data-discreet");
  });

  it("in discreet mode takes a finger too, which sends no click", () => {
    localStorage.setItem(DISCREET_KEY, "on");
    const { container } = render(<><PageHeader title="Week" /><Chart /></>);
    const slider = screen.getByRole("slider");
    box(slider, 400);
    const tap = (value: string, click = false) => {
      fireEvent.pointerDown(slider, { pointerType: "touch" });
      fireEvent.change(slider, { target: { value } });
      fireEvent.pointerUp(slider, { pointerType: "touch", clientX: 50 });
      if (click) fireEvent.click(slider, { clientX: 50, detail: 1 }); // the iPhone sends one as well
    };
    tap("0", true);
    expect(container.querySelector("[data-revealed]")).toContainElement(slider);
    expect(slider).toHaveValue("1");
    tap("0");
    expect(slider).toHaveValue("0");
    localStorage.clear();
    document.documentElement.removeAttribute("data-discreet");
  });

  it("hides every other label of a long plan on a phone, never the chosen one", () => {
    const long: Bar[] = Array.from({ length: 24 }, (_, i) => ({ key: String(i), label: String(i + 1), name: `week ${i + 1}`, value: 30, text: "30" }));
    const { container } = render(<Bars label="Kilometres a week" bars={long} chosen={22} onChoose={() => {}} unit="km" />);
    const shown = [...container.querySelectorAll("[data-bar-label]")].filter((l) => !l.className.includes(":invisible")).map((l) => l.textContent);
    expect(shown).toHaveLength(12);
    expect(shown).toContain("23");
  });

  it("draws nothing without bars, and holds a choice that is out of range", () => {
    const { container, rerender } = render(<Bars label="Load" bars={[]} chosen={0} onChoose={() => {}} unit="" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Bars label="Load" bars={bars} chosen={9} onChoose={() => {}} unit="km" />);
    expect(screen.getByRole("slider")).toHaveValue("3");
  });
});

describe("DotSlider", () => {
  function Effort() {
    const [value, setValue] = useState<number | null>(null);
    return <DotSlider label="Effort" value={value} onChange={setValue} ends={["Very easy", "Max"]} />;
  }

  it("has ten dots and no knob before an answer; a tap on a dot answers, also on the first", () => {
    const { container } = render(<Effort />);
    const slider = screen.getByRole("slider", { name: "Effort" });
    expect(container.querySelectorAll("[data-dot]")).toHaveLength(10);
    expect(container.querySelector("[data-knob]")).toBeNull();
    expect(slider).toHaveAttribute("aria-valuetext", "Not set");
    box(slider, 300);
    fireEvent.click(slider, { clientX: 5, detail: 1 });
    expect(slider).toHaveAttribute("aria-valuetext", "1 of 10");
    fireEvent.click(slider, { clientX: 165, detail: 1 });
    expect(slider).toHaveValue("6");
    expect(container.querySelector("[data-knob]")).not.toBeNull();
  });

  it.each(["Home", "ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp", "Enter", " "])("starts at the lowest value from the keyboard (%s)", (key) => {
    const onChange = vi.fn();
    const { rerender } = render(<DotSlider label="Pain" value={null} onChange={onChange} min={0} />);
    expect(fireEvent.keyDown(screen.getByRole("slider"), { key })).toBe(false); // the browser does not step as well
    expect(onChange.mock.calls).toEqual([[0]]);
    rerender(<DotSlider label="Pain" value={3} onChange={onChange} min={0} />);
    expect(fireEvent.keyDown(screen.getByRole("slider"), { key })).toBe(true); // then the keys are the browser's own
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("leaves Tab alone", () => {
    render(<Effort />);
    expect(fireEvent.keyDown(screen.getByRole("slider"), { key: "Tab" })).toBe(true);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Not set");
  });

  it("follows the keys and a drag through the real range input", () => {
    render(<Effort />);
    fireEvent.change(screen.getByRole("slider"), { target: { value: "7" } });
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "7 of 10");
  });
});

describe("Moment and PageHeader", () => {
  it("keeps the level between empty and full, and out of the way of a screen reader", () => {
    const { container, rerender } = render(<Moment level={0.4}>2:15</Moment>);
    const level = () => container.querySelector<HTMLElement>("[data-level]")!;
    expect(level().style.height).toBe("40%");
    expect(level()).toHaveAttribute("aria-hidden", "true");
    expect(level()).toHaveClass("motion-reduce:transition-none");
    rerender(<Moment level={3}>2:15</Moment>);
    expect(level().style.height).toBe("100%");
  });

  it("puts the eye left of the page's own action, and can leave the heading to the number", () => {
    render(<PageHeader title="Week 5 of 12" titleAs="p" back="/plan" actions={<button>Edit</button>} />);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent || "eye")).toEqual(["eye", "Edit"]);
    expect(screen.getByRole("link", { name: "Back" })).toHaveClass("size-11");
  });
});
