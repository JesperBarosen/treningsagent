import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProfileUpdate, TrainingProfile } from "@/lib/api";

// The training profile (#137): the form, the first-login step, the You tab
// editor, and the coach's change that the user confirms in the chat.

vi.mock("next/navigation", () => ({
  usePathname: () => "/you",
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { signOut: vi.fn() } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({ getProfile: vi.fn(), saveProfile: vi.fn(), sendChat: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getPause: async () => ({ active: null, recent: null }),
}));

const { changeLines } = await import("@/lib/profile");
const { ProfileForm } = await import("@/components/profile-form");
const { ProfileStep } = await import("@/components/profile-step");
const { ProfileView } = await import("@/app/you/profile/profile-view");
const { YouView } = await import("@/app/you/you-view");
const { Chat } = await import("@/app/chat");

const EMPTY: TrainingProfile = {
  longest_run_km: null, weekly_run_km: null, climbing_level: null, injuries: [], sessions_per_week: null,
  preferred_days: [], other_sports: null, goals_note: null, years_training: null, equipment: null,
  session_max_min: null, limits_note: null, onboarding: null,
};
const FILLED: TrainingProfile = {
  ...EMPTY, sessions_per_week: 3, preferred_days: ["tuesday", "thursday", "saturday"], longest_run_km: 8.4,
  injuries: [{ body_part: "calf", pain: 3, note: null }], onboarding: "done",
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.getProfile.mockResolvedValue(EMPTY);
  api.saveProfile.mockImplementation(async (changes) => ({ ...EMPTY, ...changes }));
});

describe("the profile form", () => {
  it("saves every field the user filled in, with days in week order", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ProfileForm initial={EMPTY} onSave={onSave} />);
    // A stepper since fix/you-subpages-style: + from Not set gives 1.
    await user.click(screen.getByRole("button", { name: "More: Sessions a week" }));
    await user.click(screen.getByRole("button", { name: "More: Sessions a week" }));
    await user.click(screen.getByRole("button", { name: "More: Sessions a week" }));
    for (const d of ["Saturday", "Tuesday", "Thursday"]) await user.click(screen.getByRole("button", { name: d }));
    await user.type(screen.getByLabelText("Longest recent run (km)"), "8,4");
    await user.type(screen.getByLabelText("Climbing level"), "projecting V5");
    await user.click(screen.getByRole("button", { name: /Add injury or pain/ }));
    await user.type(screen.getByLabelText("Body part"), "calf");
    // + from Not set gives 0, then 1, 2, 3.
    await user.click(screen.getByRole("button", { name: "More: Pain 0 to 10" }));
    await user.click(screen.getByRole("button", { name: "More: Pain 0 to 10" }));
    await user.click(screen.getByRole("button", { name: "More: Pain 0 to 10" }));
    await user.click(screen.getByRole("button", { name: "More: Pain 0 to 10" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      sessions_per_week: 3, preferred_days: ["tuesday", "thursday", "saturday"], longest_run_km: 8.4,
      climbing_level: "projecting V5", injuries: [{ body_part: "calf", pain: 3, note: null }],
    });
    // Only what changed since the last save: a longest run that is sent counts as said today.
    await user.type(screen.getByLabelText("Equipment"), "hangboard");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenLastCalledWith({ equipment: "hangboard" });
    await user.clear(screen.getByLabelText("Equipment"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenLastCalledWith({ equipment: null });
  });

  it("saves years, equipment, session time and limits, and clears them", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(<ProfileForm initial={EMPTY} onSave={onSave} />);
    await user.type(screen.getByLabelText("Running (years)"), "4");
    await user.type(screen.getByLabelText("Climbing (years)"), "1,5");
    await user.type(screen.getByLabelText("Equipment"), " hangboard ");
    await user.type(screen.getByLabelText("Practical limits"), "not before 9");
    await user.type(screen.getByLabelText("Most time for one session (min)"), "45");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const filled = {
      years_training: { running: 4, climbing: 1.5 }, equipment: "hangboard", session_max_min: 45, limits_note: "not before 9",
    };
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining(filled));
    unmount();
    render(<ProfileForm initial={{ ...EMPTY, ...filled }} onSave={onSave} />);
    for (const label of ["Running (years)", "Climbing (years)", "Equipment", "Practical limits", "Most time for one session (min)"])
      await user.clear(screen.getByLabelText(label));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ years_training: null, equipment: null, session_max_min: null, limits_note: null }),
    );
  });

  it("sends a longest run that was typed again, and a field again after a failed save", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ProfileForm initial={FILLED} onSave={onSave} />);
    const longest = screen.getByLabelText("Longest recent run (km)");
    await user.clear(longest);
    await user.type(longest, "8.4");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenLastCalledWith({ longest_run_km: 8.4 });
    onSave.mockRejectedValueOnce(new Error("the answer was lost"));
    await user.type(screen.getByLabelText("Equipment"), "hangboard");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.clear(screen.getByLabelText("Equipment"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenLastCalledWith({ equipment: null });
  });

  it("says what is wrong with a session time or years that the server would refuse", async () => {
    const user = userEvent.setup();
    render(<ProfileForm initial={EMPTY} onSave={vi.fn()} />);
    const minutes = screen.getByLabelText("Most time for one session (min)");
    for (const value of ["5", "45,5", "an hour"]) {
      await user.clear(minutes);
      await user.type(minutes, value);
      expect(minutes).toBeInvalid();
      expect(screen.getByText("Give whole minutes, from 10 to 600.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    }
    await user.clear(minutes);
    await user.type(screen.getByLabelText("Strength (years)"), "81");
    expect(screen.getByText("Give a number of years, from 0 to 80.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("won't save a bad number or an injury without a body part, and blurs values in discreet mode", async () => {
    const user = userEvent.setup();
    render(<ProfileForm initial={EMPTY} onSave={vi.fn()} />);
    await user.type(screen.getByLabelText("Typical week (km)"), "lots");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.clear(screen.getByLabelText("Typical week (km)"));
    await user.click(screen.getByRole("button", { name: /Add injury or pain/ }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Remove injury" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(screen.getByLabelText("Typical week (km)")).toHaveAttribute("data-sensitive");
    expect(screen.getByText(/never diagnoses/)).toBeInTheDocument();
  });
});

describe("the first-login step", () => {
  it("shows until saved, and saving marks it done", async () => {
    const user = userEvent.setup();
    render(<ProfileStep />);
    expect(await screen.findByRole("heading", { name: "Tell the coach about you" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "More: Sessions a week" }));
    await user.click(screen.getByRole("button", { name: "More: Sessions a week" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(api.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ sessions_per_week: 2, onboarding: "done" }));
    expect(screen.queryByRole("heading", { name: "Tell the coach about you" })).toBeNull();
  });

  it("can be skipped, and is then not shown again", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ProfileStep />);
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    expect(api.saveProfile).toHaveBeenCalledWith({ onboarding: "skipped" });
    expect(screen.queryByRole("heading", { name: "Tell the coach about you" })).toBeNull();
    unmount();
    api.getProfile.mockResolvedValue({ ...EMPTY, onboarding: "skipped" });
    render(<ProfileStep />);
    await Promise.resolve();
    expect(screen.queryByRole("heading", { name: "Tell the coach about you" })).toBeNull();
  });

  it("stays out of the way when the profile can't be loaded", async () => {
    api.getProfile.mockRejectedValue(new Error("offline"));
    const { container } = render(<ProfileStep />);
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
  });
});

describe("the You tab", () => {
  it("links to the profile editor, which loads and saves it", async () => {
    render(<YouView />);
    expect(screen.getByRole("link", { name: /Training profile/ })).toHaveAttribute("href", "/you/profile");

    api.getProfile.mockResolvedValue(FILLED);
    const user = userEvent.setup();
    render(<ProfileView />);
    expect(await screen.findByRole("spinbutton", { name: "Sessions a week" })).toHaveAttribute("aria-valuenow", "3");
    expect(screen.getByRole("button", { name: "Tuesday" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("calf")).toBeInTheDocument(); // a row; the form opens only to edit
    await user.click(screen.getByRole("button", { name: "More: Sessions a week" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(api.saveProfile).toHaveBeenCalledWith({ sessions_per_week: 4, onboarding: "done" });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
  });
});

describe("a profile change the coach proposes", () => {
  const UPDATE: ProfileUpdate = {
    profile_update: true, stored: false,
    changes: { sessions_per_week: 2, injuries: [{ body_part: "knee", pain: 4, note: null }] },
    before: { sessions_per_week: 3, injuries: [] },
  };

  async function chatWithUpdate() {
    api.getProfile.mockResolvedValue(FILLED); // no first-login step in the way
    api.sendChat.mockResolvedValue({
      reply: "Ready to save.", history: [{ role: "user", content: "x" }, { role: "assistant", content: [] }],
      conversation_id: "c1", logged_sessions: [], profile_updates: [UPDATE],
    });
    const user = userEvent.setup();
    render(<Chat />);
    await user.type(await screen.findByLabelText("Message"), "Only twice a week now, and my knee hurts{Enter}");
    return { user, card: await screen.findByRole("region", { name: "Profile change" }) };
  }

  it("shows what changes and stores nothing until Save", async () => {
    const { user, card } = await chatWithUpdate();
    expect(within(card).getByText("Profile change · not saved yet")).toBeInTheDocument();
    expect(card).toHaveTextContent("Sessions a week: 3 → 2");
    expect(card).toHaveTextContent("Injuries or pain: Not set → knee, pain 4/10");
    expect(api.saveProfile).not.toHaveBeenCalled();
    await user.click(within(card).getByRole("button", { name: "Save" }));
    expect(api.saveProfile).toHaveBeenCalledWith(UPDATE.changes);
    expect(await within(card).findByText("Profile updated")).toBeInTheDocument();
    api.sendChat.mockResolvedValue({ reply: "ok", history: [], conversation_id: "c1", logged_sessions: [] });
    await user.type(screen.getByLabelText("Message"), "Thanks{Enter}");
    expect(JSON.stringify(api.sendChat.mock.calls.at(-1)![1])).toContain(
      "[User saved the profile change: Sessions a week: 2; Injuries or pain: knee, pain 4/10.]",
    );
  });

  it("puts the newer fields in words", () => {
    const changes = { years_training: { climbing: 2, running: 4.5 }, session_max_min: 45, equipment: null };
    expect(changeLines(changes, { session_max_min: 60 })).toEqual([
      { label: "Years of training", from: "Not set", to: "running 4.5, climbing 2" },
      { label: "Most time for one session", from: "60 min", to: "45 min" },
      { label: "Equipment", from: "Not set", to: "Not set" },
    ]);
  });

  it("dismisses without storing anything", async () => {
    const { user, card } = await chatWithUpdate();
    await user.click(within(card).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("region", { name: "Profile change" })).toBeNull();
    expect(api.saveProfile).not.toHaveBeenCalled();
    api.sendChat.mockResolvedValue({ reply: "ok", history: [], conversation_id: "c1", logged_sessions: [] });
    await user.type(screen.getByLabelText("Message"), "OK{Enter}");
    expect(JSON.stringify(api.sendChat.mock.calls.at(-1)![1])).toContain("[User dismissed the profile change:");
  });
});
