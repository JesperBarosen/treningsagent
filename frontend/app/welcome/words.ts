// The landing page's words. Every number and every claim here has a test that
// reads its source (tests/landing-claims.test.tsx). A new sentence needs one too.

export const TITLE = "A coach that shows its reasons";

/** The three steps, in the order of the page. */
export const STEPS = [
  {
    mark: "Start",
    label: "An AI coach for running and climbing",
    text: "Running and climbing in one plan. Every run comes with the why.",
  },
  {
    mark: "The limit",
    number: "10",
    unit: "%",
    title: "longer than your longest run in 30 days is the standard limit for a planned run",
    layers: [
      ["Your session", "What to do today"],
      ["The research", "The limit, and the study behind it"],
      ["Your plan", "The week it all has to fit into"],
    ],
  },
  {
    mark: "The research",
    number: "27",
    unit: "studies",
    title: "behind one answer about easing off before a race",
    text: "Ask about your own training too. It works from the numbers you log, and fewer than three sessions never make a trend.",
  },
] as const;

/** The code and its README, which says how it is built. */
export const SOURCE_URL = "https://github.com/JesperBarosen/treningsagent";
