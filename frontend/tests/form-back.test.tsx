// The phone's Back in a gym or a log form closes the form, not the page, and asks when something is not saved.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getGyms: vi.fn(), createGym: vi.fn(), updateGym: vi.fn(), getTemplates: vi.fn(), createTemplate: vi.fn(),
  getGoals: async () => [], getSessions: async () => [],
}));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { GymsView } = await import("@/app/gyms/gyms-view");
const { TemplatesView } = await import("@/app/templates/templates-view");

const GYM = {
  id: 3, name: "Klatreverket", range_system: "v", archived: false,
  colours: [{ id: 31, name: "green", colour: "#3fae5f", range: ["V0", "V1"], range_text: "V0–V1", archived: false }],
};
const FORM = { id: 5, name: "Board", sport: "climbing", core_fields: [], archived: false, fields: [] };

const phoneBack = () => act(async () => window.history.back());
const question = () => screen.findByRole("alertdialog", { name: "Not saved" });
/** The page on its own, with another page before it, as on a phone. */
let base = 0;

beforeEach(() => {
  vi.clearAllMocks();
  api.getGyms.mockResolvedValue({ gyms: [GYM], last_gym_id: 3 });
  api.getTemplates.mockResolvedValue({ templates: [FORM], starters: [] });
  api.updateGym.mockResolvedValue(GYM);
  window.history.pushState(null, "", `/before-${++base}`);
  window.history.pushState(null, "", `/page-${base}`);
});

describe.each([
  { name: "a gym", View: GymsView, open: "Edit Klatreverket", field: "Klatreverket", list: "Add a gym" },
  { name: "a log form", View: TemplatesView, open: /^Board/, field: "Board", list: "Make your own form" },
])("Back in $name", ({ View, open, field, list }) => {
  const opened = async () => {
    render(<View />);
    await userEvent.click(await screen.findByRole("button", { name: open }));
    return screen.getByDisplayValue(field);
  };
  const isList = () => screen.findByRole("button", { name: list });
  const here = () => window.location.pathname;

  it("closes a form with no changes without a question, and the next Back leaves the page", async () => {
    await opened();
    await phoneBack();
    await isList();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(here()).toBe(`/page-${base}`);
    await phoneBack();
    await waitFor(() => expect(here()).toBe(`/before-${base}`));
  });

  it("asks before a change is lost, and Go on keeps it", async () => {
    const input = await opened();
    await userEvent.type(input, " 2");
    await phoneBack();
    await question();
    await userEvent.click(screen.getByRole("button", { name: "Go on" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(input).toHaveValue(`${field} 2`);
    expect(input).toHaveFocus();
    await phoneBack(); // it asks each time
    await question();
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    await isList();
    expect(here()).toBe(`/page-${base}`);
  });

  it("Cancel closes at once with no changes, and asks the same question with one", async () => {
    await opened();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await isList();
    await userEvent.click(screen.getByRole("button", { name: open }));
    await userEvent.type(screen.getByDisplayValue(field), "x");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await question();
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    await isList();
    await phoneBack(); // no way out left an entry behind
    await waitFor(() => expect(here()).toBe(`/before-${base}`));
  });
});

it("two quick taps on Cancel close the form, and not the page too", async () => {
  render(<GymsView />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit Klatreverket" }));
  const cancel = screen.getByRole("button", { name: "Cancel" });
  const back = vi.spyOn(window.history, "back"); // jsdom makes one step of two; a phone does not
  act(() => (cancel.click(), cancel.click()));
  await screen.findByRole("button", { name: "Add a gym" });
  expect(back).toHaveBeenCalledOnce();
  back.mockRestore();
  expect(window.location.pathname).toBe(`/page-${base}`);
});

it("a saved gym closes without a question, and Back then leaves the page", async () => {
  render(<GymsView />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit Klatreverket" }));
  await userEvent.type(screen.getByDisplayValue("Klatreverket"), " 2");
  await userEvent.click(screen.getByRole("button", { name: "Save gym" }));
  await screen.findByRole("button", { name: "Add a gym" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await phoneBack();
  await waitFor(() => expect(window.location.pathname).toBe(`/before-${base}`));
});
