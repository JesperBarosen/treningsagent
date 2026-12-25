import { WIDE_PAGE } from "@/components/two-columns";
import { TodayView } from "./today/today-view";

/** Today is the start page (#183): today's session, the week, the goal and the load. */
export default function Home() {
  return (
    <div className={WIDE_PAGE}>
      <TodayView />
    </div>
  );
}
