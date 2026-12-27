import type { Metadata, Viewport } from "next";
import { BigNumber } from "@/components/big-number";
import { BUTTON, BUTTON_LOOK } from "@/components/button-look";
import { TryDemo } from "@/components/demo/try-demo";
import { Wordmark } from "@/components/logo";
import { THEME_COLORS } from "@/lib/theme";
import { ForgetVisit, LandingMotion } from "./landing";
import { Phone } from "./phone";
import { SOURCE_URL, STEPS, TITLE } from "./words";
import "./landing.css";

const title = "treningsagent: an AI coach for running and climbing";
const description = "A coach that shows its reasons. Try the demo with a made-up athlete, with no account.";

// The picture in a link preview is opengraph-image.png in this folder, made by
// `npm run screenshots:readme`.
export const metadata: Metadata = {
  // A canonical link must be a whole address. It is the one in the README.
  metadataBase: new URL("https://treningsagent.vercel.app"),
  title: { absolute: title },
  description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", siteName: "treningsagent", title: TITLE, description, url: "/" },
  twitter: { card: "summary_large_image", title: TITLE, description },
};

/** The browser's own bar is dark too, also for a visitor in light mode. */
export const viewport: Viewport = { themeColor: THEME_COLORS.dark };

/** What a signed-out visitor gets at "/" (proxy.ts). A static page: it reaches
 *  neither the sign-in library, the charts nor the chat (tests/landing-page.test.tsx).
 *  Its links are plain anchors, so the app is loaded anew behind them. */
export default function Welcome() {
  const [first, limit, research] = STEPS;
  return (
    <div data-site="">
      <div data-track="">
        <div data-stage="">
          <div data-sky="" aria-hidden="true" />
          <div data-level="" aria-hidden="true" className="bg-linear-to-b from-level to-level-deep" />
          <header data-moment="" className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
            <Wordmark />
            <a href="/sign-in" className="inline-flex min-h-11 items-center text-[1.0625rem] font-medium">
              Sign in
            </a>
          </header>

          <div data-step="0" data-moment="" className="flex flex-col gap-4">
            <p className="section-label">{first.label}</p>
            <h1 data-title="" className="leading-none font-light tracking-[-0.045em] text-balance">
              {TITLE}
            </h1>
            <p data-lead="">{first.text}</p>
          </div>

          <div data-step="1" data-moment="" className="flex flex-col gap-4">
            <h2 className="flex flex-col gap-4 font-light">
              <BigNumber as="span" size="step" value={limit.number} unit={limit.unit} joined sensitive={false} />
              <span data-said="" className="border-t border-line-strong pt-4 font-normal text-balance">
                {" "}
                {limit.title}
              </span>
            </h2>
            <ul data-layers="" className="text-[1.0625rem]">
              {limit.layers.map(([name, what]) => (
                <li key={name} className="flex flex-wrap gap-x-4 border-t border-line py-3">
                  <span className="min-w-30 font-semibold">{name}</span> <span className="min-w-0 grow basis-40">{what}</span>
                </li>
              ))}
            </ul>
          </div>

          <div data-step="2" data-moment="" className="flex flex-col gap-4">
            <h2 className="flex flex-col gap-4 font-light">
              <BigNumber as="span" size="step" value={research.number} unit={research.unit} sensitive={false} />
              <span data-said="" className="border-t border-line-strong pt-4 font-normal text-balance">
                {" "}
                {research.title}
              </span>
            </h2>
            <p data-lead="">{research.text}</p>
            <a href={SOURCE_URL} className={`${BUTTON} ${BUTTON_LOOK.text} -my-2 -ml-3 self-start`}>
              How it is built
            </a>
          </div>

          <Phone />
        </div>
      </div>
      <div data-cta="" data-moment="">
        <TryDemo />
      </div>
      <LandingMotion />
      <ForgetVisit />
    </div>
  );
}
