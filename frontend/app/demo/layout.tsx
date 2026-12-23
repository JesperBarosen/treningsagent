import type { Metadata } from "next";
import { DemoBar } from "@/components/demo/demo-bar";
import "./demo.css";

// What a chat or a social network shows for a link to the demo. The picture is
// opengraph-image.png in this folder, made by `npm run screenshots:readme`.
const title = "An AI coach for running and climbing";
const description = "Try it with a made-up athlete. No account, and nothing is saved.";

export const metadata: Metadata = {
  description,
  openGraph: { type: "website", siteName: "treningsagent", title, description },
  twitter: { card: "summary_large_image", title, description },
};

/** The demo: the real screens with a made-up athlete (docs/architecture.md, "The demo"). */
export default function DemoLayout({ children }: LayoutProps<"/demo">) {
  return (
    <div data-demo>
      <DemoBar />
      {children}
    </div>
  );
}
