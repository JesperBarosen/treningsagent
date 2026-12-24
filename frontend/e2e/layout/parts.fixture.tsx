// The shared parts that no page uses yet, with the values that are hardest to
// fit. parts.layout.ts renders this to markup and measures it inside the app's
// own page, so the fonts and the CSS are the real ones.
import { renderToStaticMarkup } from "react-dom/server";
import { Bars, type Bar } from "@/components/bars";
import { BigNumber, BigTitle } from "@/components/big-number";
import { DayLine } from "@/components/day-line";
import { DotSlider } from "@/components/dot-slider";
import { LineSection } from "@/components/line-section";
import { Moment } from "@/components/moment";
import { Button } from "@/components/states";

const LONG = "Limit bouldering on the steep wall, then core and stretching"; // 60 characters
const VALUES = ["21.1", "100", "1:51", "12 450"];
const none = () => {};
const weeks: Bar[] = Array.from({ length: 12 }, (_, i) => ({
  key: String(i),
  label: i % 4 === 3 ? `W${i + 1}` : "",
  name: `week ${i + 1}`,
  value: i > 8 ? 0 : 10 + ((i * 7) % 23),
  text: i > 8 ? "0" : String(10 + ((i * 7) % 23)),
  plan: i > 7 ? { value: 26, text: "26" } : undefined,
}));

export const parts = () =>
  renderToStaticMarkup(
    <div>
      {(["hero", "page", "section", "row", "stat"] as const).flatMap((size) =>
        VALUES.map((v) => <BigNumber key={size + v} size={size} value={v} unit="km" caption="Thursday 24 December, planned" />),
      )}
      <BigTitle>{LONG}</BigTitle>
      <LineSection label="Load" side aside="240">
        <BigNumber size="row" value="12 450" unit="kg" caption="more than last week" />
      </LineSection>
      <LineSection label="This week" aside="9 km, 7 sent">
        <ul>
          <DayLine day={{ weekday: "Mon", date: "21", name: "Monday 21 December" }} sport="running" name="Easy run" note="Easy pace" value="6.2" unit="km" done href="/sessions" />
          <DayLine day={{ weekday: "Thu", date: "24", name: "Thursday 24 December" }} sport="climbing" name={LONG} note={LONG} value="1:51" unit="h" done={false} today href="/sessions" />
          <DayLine day={null} sport="strength" name="Donaudampfschifffahrtsgesellschaft" value="12 450" unit="kg" done={false} href="/sessions" />
        </ul>
      </LineSection>
      <Bars label="Kilometres a week" bars={weeks} chosen={8} onChoose={none} unit="km" />
      <Bars label="Boulders a week" bars={weeks} chosen={10} onChoose={none} unit="sent" sport="climbing" number="section" />
      <DotSlider label="Effort" value={6} onChange={none} ends={["Very easy", "Max"]} />
      <DotSlider label="Pain" value={null} onChange={none} />
      <div>
        <Button>Start</Button> <Button variant="outline">Log by hand</Button> <Button variant="text">Edit</Button> <Button variant="danger">Remove</Button>
      </div>
      {[0.2, 1].map((level) => (
        <Moment key={level} level={level} className="p-5">
          <BigNumber size="full" value="2:15" caption="of 45 minutes" ticking />
          <LineSection label="Next" side>
            <p className="text-ink-muted">Rest for two minutes</p>
          </LineSection>
          <DotSlider label="Effort" value={3} onChange={none} ends={["Very easy", "Max"]} />
          <Button>Resume</Button> <Button variant="outline">Finish</Button> <Button variant="text">Leave</Button> <Button variant="danger">Discard</Button>
          <p className="text-danger">The session was not saved.</p>
          <p className="rounded-md bg-danger-soft p-3 text-danger">Try again.</p>
          <Button disabled>Saving</Button>
        </Moment>
      ))}
    </div>,
  );
