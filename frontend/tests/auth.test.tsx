import { act, render, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as report from "@/lib/report";

const auth = {
  signInWithOtp: vi.fn(),
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
  signUp: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
};
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth }),
  accessToken: async () => (await auth.getSession()).data.session?.access_token ?? null,
}));

const { SignInForm, SignInFormFromUrl } = await import("@/app/sign-in/sign-in-form");
const { SetPasswordForm } = await import("@/app/account/set-password-form");
const { getSessions } = await import("@/lib/api");

beforeEach(() => {
  vi.resetAllMocks();
  auth.signOut.mockResolvedValue({ error: null });
});

describe("SignInForm", () => {
  it("drops what the last visit handed to a page, unless its session is still here", () => {
    sessionStorage.setItem("treningsagent.reviewDraft", "private");
    document.cookie = "sb-localhost-auth-token.0=x";
    render(<SignInForm />).unmount();
    expect(sessionStorage.getItem("treningsagent.reviewDraft")).toBe("private");
    document.cookie = "sb-localhost-auth-token.0=; max-age=0"; // ended from another device
    render(<SignInForm />);
    expect(sessionStorage.getItem("treningsagent.reviewDraft")).toBeNull();
  });

  async function submit(email = "me@example.com") {
    render(<SignInForm />);
    await userEvent.click(screen.getByRole("button", { name: "Use an email link" }));
    await userEvent.type(screen.getByLabelText("Email"), email);
    await userEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));
  }

  it("asks for a link without ever creating an account", async () => {
    auth.signInWithOtp.mockResolvedValue({ error: null });
    await submit();
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: "me@example.com",
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/auth/confirm` },
    });
    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("If me@example.com has access, a sign-in link is on its way.");
  });

  it("answers an uninvited address the same way", async () => {
    auth.signInWithOtp.mockResolvedValue({ error: { status: 422, message: "Signups not allowed for otp" } });
    await submit("stranger@example.com");
    expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("If stranger@example.com has access, a sign-in link is on its way.");
  });

  it("goes back from the sent email to the form, with the address still in it", async () => {
    auth.signInWithOtp.mockResolvedValue({ error: null });
    await submit();
    await userEvent.click(await screen.findByRole("button", { name: "Use another email" }));
    expect(screen.getByLabelText("Email")).toHaveValue("me@example.com");
    expect(screen.getByRole("button", { name: "Email me a sign-in link" })).toBeEnabled();
  });

  it("says when too many emails were sent", async () => {
    auth.signInWithOtp.mockResolvedValue({ error: { status: 429, message: "rate limit" } });
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many sign-in emails");
  });

  it("explains a failed link, and a new one can be asked for at once", () => {
    render(<SignInForm linkFailed />);
    expect(screen.getByRole("alert")).toHaveTextContent("didn't work");
    expect(screen.getByRole("button", { name: "Email me a sign-in link" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use a password" })).toBeInTheDocument();
  });

  it("keeps what was filled in before the script started", async () => {
    const box = document.body.appendChild(document.createElement("div"));
    box.innerHTML = renderToString(<SignInFormFromUrl />);
    const email = box.querySelector<HTMLInputElement>("#email")!;
    const password = box.querySelector<HTMLInputElement>("#password")!;
    email.value = "me@example.com";
    password.value = "wrong";
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: { status: 400, message: "" } });
    let root: Root;
    await act(async () => { root = hydrateRoot(box, <SignInFormFromUrl />); });
    expect(box.querySelector("#email")).toBe(email); // the same field, so the focus stays too
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "me@example.com", password: "wrong" });
    expect(email).toHaveValue("me@example.com");
    act(() => root.unmount());
    box.remove();
  });

  it("starts with the password, and has a way to a link, to the demo, and says it is invite only", () => {
    const { container } = render(<SignInForm />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Train with a coach that reads your log");
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(container).toHaveTextContent("invite only");
    expect(screen.getByRole("button", { name: "Use an email link" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Try the demo" })).toHaveAttribute("href", "/demo");
  });

  it("answers a forgotten password with the link, says how to set a new one, and keeps the email and the focus", async () => {
    render(<SignInForm />);
    await userEvent.type(screen.getByLabelText("Email"), "me@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Forgot password" }));
    const heading = screen.getByRole("heading", { name: "Sign in with a link" });
    expect(heading.parentElement).toHaveFocus();
    expect(heading.parentElement).toHaveTextContent("Then you can set a new password under Account.");
    expect(screen.getByLabelText("Email")).toHaveValue("me@example.com");
    expect(screen.queryByLabelText("Password")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Use a password" }));
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });
});

describe("SignInForm with a password", () => {
  const replace = vi.fn();
  beforeEach(() => vi.stubGlobal("location", { ...window.location, origin: "http://localhost:3000", replace }));
  afterEach(() => vi.unstubAllGlobals());

  async function submit(password = "correct horse") {
    render(<SignInForm />);
    await userEvent.type(screen.getByLabelText("Email"), "me@example.com");
    await userEvent.type(screen.getByLabelText("Password"), password);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  }

  it("signs in an existing user and opens the app, never signing up", async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: null });
    await submit();
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "me@example.com", password: "correct horse" });
    expect(replace).toHaveBeenCalledWith("http://localhost:3000/");
    expect(auth.signUp).not.toHaveBeenCalled();
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("gives one answer for a wrong password or an unknown address", async () => {
    auth.signInWithPassword.mockResolvedValue({
      data: {},
      error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" },
    });
    await submit("wrong");
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
    expect(replace).not.toHaveBeenCalled();
  });

  it("says when there were too many attempts", async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: { status: 429, message: "rate limit" } });
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts");
  });
});

describe("SetPasswordForm", () => {
  const button = () => screen.getByRole("button", { name: "Set password" });
  async function fill(password: string, confirm = password) {
    render(<SetPasswordForm />);
    await userEvent.type(screen.getByLabelText("New password"), password);
    await userEvent.type(screen.getByLabelText("Repeat password"), confirm);
  }

  it("needs at least 8 characters, typed twice the same", async () => {
    await fill("short");
    expect(button()).toBeDisabled();
    expect(screen.getByText("At least 8 characters.")).toBeInTheDocument();
  });

  it("won't save when the two passwords differ", async () => {
    await fill("long enough", "long enougj");
    expect(button()).toBeDisabled();
    expect(screen.getByText("The passwords don't match.")).toBeInTheDocument();
  });

  it("sets the password for the signed-in user", async () => {
    auth.updateUser.mockResolvedValue({ data: {}, error: null });
    await fill("long enough");
    await userEvent.click(button());
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "long enough" });
    expect(await screen.findByRole("status")).toHaveTextContent("Password saved");
  });

  it.each([[500, 1], [0, 0]])("a new password that failed with status %i is told to the maintainer %i times", async (status, times) => {
    const told = vi.spyOn(report, "reportFailedSave").mockImplementation(() => {});
    auth.updateUser.mockResolvedValue({ data: {}, error: { status, message: "x" } });
    await fill("long enough");
    await userEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save the password");
    expect(told).toHaveBeenCalledTimes(times);
    told.mockRestore();
  });

  it("explains an error from Supabase", async () => {
    auth.updateUser.mockResolvedValue({ data: {}, error: { status: 422, code: "same_password", message: "" } });
    await fill("long enough");
    await userEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent("already your password");
  });
});

describe("API client", () => {
  const fetchMock = vi.fn();
  const replace = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { ...window.location, origin: "http://localhost:3000", replace });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the access token as a bearer token", async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: "tok" } } });
    fetchMock.mockResolvedValue(new Response("[]", { status: 200 }));
    await getSessions(7);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.authorization).toBe("Bearer tok");
  });

  it("signs out locally and goes to /sign-in on a 401", async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: "stale" } } });
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    await expect(getSessions(7)).rejects.toMatchObject({ status: 401 });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(replace).toHaveBeenCalledWith("http://localhost:3000/sign-in");
  });
});
