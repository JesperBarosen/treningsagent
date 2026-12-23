import { DemoBar } from "@/components/demo/demo-bar";
import "./demo.css";

/** The demo: the real screens with a made-up athlete (docs/architecture.md, "The demo"). */
export default function DemoLayout({ children }: LayoutProps<"/demo">) {
  return (
    <div data-demo>
      <DemoBar />
      {children}
    </div>
  );
}
