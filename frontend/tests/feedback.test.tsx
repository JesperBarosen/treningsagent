// The form that sends a message to the maintainer: under You, and on the page that says something went wrong.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/you/feedback", useRouter: () => ({}), useSearchParams: () => new URLSearchParams(address.query) }));
vi.mock("@/lib/supabase/client", () => ({ accessToken: async () => "token", supabaseBrowser: () => ({}) }));

const { default: FeedbackPage } = await import("@/app/you/feedback/page");
const { ErrorPage } = await import("@/components/error-page");
const savedReads = await import("@/lib/saved-reads");
const { createNote, sendFeedback } = await import("@/lib/api");

const fetched = vi.fn();
const answer = (status: number, body: unknown) => fetched.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const TEXT = "The chart is empty after a climb.";
const box = () => screen.getByLabelText<HTMLTextAreaElement>("Your message");
/** What the form keeps between two visits is not from the test before. */
async function type(text: string) {
  await userEvent.clear(box());
  await userEvent.type(box(), text);
}
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  fetched.mockReset();
  vi.stubGlobal("fetch", fetched);
  document.cookie = "sb-test-auth-token=x";
  window.history.replaceState(null, "", "/you/feedback");
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "sb-test-auth-token=; max-age=0";
});

describe("from Import my plan", () => {
  it("goes back there, and says that the plan is not sent", () => {
    address.query = "from=import";
    render(<FeedbackPage />);
    address.query = "";
    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute("href", "/plan/import");
    expect(screen.getByText(/Your plan is not sent with your message/)).toBeInTheDocument();
    expect(box()).toHaveValue("");
  });
  it("from You nothing is said about a plan", () => {
    render(<FeedbackPage />);
    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute("href", "/you");
    expect(screen.queryByText(/Your plan is not sent/)).toBeNull();
  });
});

describe("Send feedback", () => {
  it("starts with an empty form on the next visit, not with Thank you", async () => {
    answer(201, { id: "a" });
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <FeedbackPage />
      </Activity>
    );
    const { rerender } = render(page("visible"));
    await userEvent.click(screen.getByRole("radio", { name: "I have an idea" }));
    await type(TEXT);
    await press("Send");
    await screen.findByText("Thank you, it is sent");
    rerender(page("hidden")); // Next keeps the page that was left
    rerender(page("visible"));
    expect(await screen.findByRole("button", { name: "Send" })).toBeVisible();
    expect(box()).toHaveValue("");
    expect(screen.getByRole("radio", { name: "I have an idea" })).not.toBeChecked();
  });
  it("sends the choice and the words, and says thank you", async () => {
    answer(201, { id: "a" });
    render(<FeedbackPage />);
    await userEvent.click(screen.getByRole("radio", { name: "I have an idea" }));
    await type(TEXT);
    await press("Send");
    expect(await screen.findByRole("status")).toHaveTextContent("Thank you, it is sent");
    expect(screen.getByRole("status")).toHaveFocus();
    expect(fetched).toHaveBeenCalledOnce();
    expect(fetched.mock.calls[0][0]).toMatch(/\/feedback$/);
    expect(JSON.parse(fetched.mock.calls[0][1].body)).toEqual({ kind: "idea", text: TEXT });
    await press("Write another one");
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
  });

  it("asks for what is missing, and sends nothing", async () => {
    render(<FeedbackPage />);
    await press("Send");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose what it is about first");
    await userEvent.click(screen.getByRole("radio", { name: "Something else" }));
    await type("   ");
    await press("Send");
    expect(screen.getByRole("alert")).toHaveTextContent("Write a few words first");
    expect(fetched).not.toHaveBeenCalled();
  });

  it.each([
    ["no network", () => fetched.mockRejectedValue(new TypeError("Load failed")), "Check your connection"],
    ["number 11 of a day", () => answer(429, { detail: "You have sent 10 today, and that is the most. Send this one tomorrow." }), "Send this one tomorrow"],
    ["the database", () => answer(503, { detail: "Your feedback was not saved. Try again." }), "was not saved"],
    ["a crash", () => answer(500, {}), "Tap Send again"],
  ])("keeps the text and the choice when it was not sent: %s", async (_, set, says) => {
    set();
    render(<FeedbackPage />);
    await userEvent.click(screen.getByRole("radio", { name: "Something is wrong" }));
    await type(TEXT);
    await press("Send");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(says);
    expect(alert).toHaveTextContent("Your text is still here");
    expect(box()).toHaveValue(TEXT);
    expect(screen.getByRole("radio", { name: "Something is wrong" })).toBeChecked();
    fetched.mockReset();
    answer(201, { id: "a" });
    await press("Send");
    expect(await screen.findByRole("status")).toHaveTextContent("Thank you");
  });

  it("stays when the session has ended, so that the text can be copied", async () => {
    answer(401, { detail: "No" });
    render(<FeedbackPage />);
    await userEvent.click(screen.getByRole("radio", { name: "Something else" }));
    await type(TEXT);
    await press("Send");
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended. Copy your text");
    expect(box()).toHaveValue(TEXT);
    expect(document.cookie).toContain("sb-test-auth-token");
    await userEvent.clear(box());
  });

  it("says how much is too much, and cuts nothing off", async () => {
    render(<FeedbackPage />);
    await userEvent.click(screen.getByRole("radio", { name: "Something else" }));
    await userEvent.clear(box());
    await userEvent.click(box());
    await userEvent.paste("a".repeat(2500));
    expect(screen.getByText("500 characters too many")).toBeInTheDocument();
    await press("Send");
    expect(screen.getByRole("alert")).toHaveTextContent("The most is 2000 characters. Take 500 away.");
    expect(box().value).toHaveLength(2500);
    expect(fetched).not.toHaveBeenCalled();
    await userEvent.clear(box());
    await userEvent.click(box());
    await userEvent.paste("🧗".repeat(1500)); // 3,000 for JavaScript, 1,500 for the server
    answer(201, { id: "a" });
    await press("Send");
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });

  it("two taps send one", async () => {
    let done: (r: Response) => void = () => {};
    fetched.mockReturnValue(new Promise((r) => (done = r)));
    render(<FeedbackPage />);
    await userEvent.click(screen.getByRole("radio", { name: "Something else" }));
    await type(TEXT);
    await press("Send");
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    await waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    done(new Response("{}", { status: 201 }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });

  it("does not throw away what the screens keep, as other writes do", async () => {
    const dropped = vi.spyOn(savedReads, "writeAndDrop");
    answer(201, { id: "a" });
    await sendFeedback("idea", TEXT);
    expect(dropped).not.toHaveBeenCalled();
    answer(201, { id: 1 });
    await createNote({ text: "Prefers mornings", kind: "preference", sport: null }).catch(() => {});
    expect(dropped).toHaveBeenCalledOnce();
    dropped.mockRestore();
  });

  it("says who reads it, and what goes to Sentry", () => {
    render(<FeedbackPage />);
    expect(screen.getByText(/Only the person who runs this app/)).toBeInTheDocument();
    expect(screen.getByText(/It never gets your message, your chat, your training, or who you are/)).toBeInTheDocument();
  });

  it("the demo sends nothing", async () => {
    window.history.replaceState(null, "", "/demo/you/feedback");
    render(<FeedbackPage />);
    await userEvent.click(screen.getByRole("radio", { name: "Something else" }));
    await type(TEXT);
    await press("Send");
    await screen.findByRole("alert", {}, { timeout: 10_000 }); // the demo's own code loads first
    expect(fetched).not.toHaveBeenCalled();
    await userEvent.clear(box());
  }, 20_000);
});

describe("on the error page", () => {
  const crash = () => render(<ErrorPage error={new Error("x")} retry={() => {}} />);

  it("opens with 'Something is wrong' chosen", async () => {
    const { unmount } = crash();
    expect(screen.getByRole("button", { name: "Try again" })).toHaveClass("bg-accent");
    await press("Tell what happened");
    expect(screen.getByRole("radio", { name: "Something is wrong" })).toBeChecked();
    expect(box()).toHaveFocus();
    expect(screen.getByRole("button", { name: "Try again" })).not.toHaveClass("bg-accent"); // one main action
    expect(screen.getByRole("alert")).not.toContainElement(box()); // it would be read aloud at each letter
    await type(TEXT);
    unmount(); // "Try again", and the page crashes again
    crash();
    await press("Tell what happened");
    expect(box()).toHaveValue(TEXT);
    answer(201, { id: "a" });
    await press("Send");
    expect(await screen.findByText("Thank you, it is sent")).toBeInTheDocument();
  });

  it("is not there for a visitor, in the demo, or when a file did not load", () => {
    const none = () => expect(screen.queryByRole("button", { name: "Tell what happened" })).toBeNull();
    const { unmount } = render(<ErrorPage error={Object.assign(new Error("x"), { name: "ChunkLoadError" })} retry={() => {}} />);
    none();
    unmount();
    window.history.replaceState(null, "", "/demo");
    const demo = crash();
    none();
    demo.unmount();
    window.history.replaceState(null, "", "/");
    document.cookie = "sb-test-auth-token=; max-age=0";
    crash();
    none();
  });
});
