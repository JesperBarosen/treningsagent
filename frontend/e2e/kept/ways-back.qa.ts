import { expect, test } from "../qa/harness";

// Ways in and out, found by a walk through the whole app: the arrow goes back to the page the user came from,
// and a page that was left with a sheet open never keeps the next page dead. Only a browser can see the second.
// It needs the real API on 8099, as first-day.qa.ts does (either server will do):
//   QA_DIR=e2e/kept QA_REAL_API=1 npx playwright test -c playwright.qa.config.ts ways-back

test("the arrow leads back, and no page is dead after a sheet", async ({ page, request }) => {
  expect((await request.post("http://127.0.0.1:8099/qa/reset")).ok()).toBe(true);
  const link = (name: string | RegExp) => page.getByRole("link", { name }).filter({ visible: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
  const at = (path: string) => expect(page).toHaveURL((url) => url.pathname === path);

  await test.step("Your week, opened from You", async () => {
    await page.goto("/you");
    await link("Your week").click();
    await at("/review");
    await link("Back").click();
    await at("/you");
  });

  await test.step("the gyms, from the sheet in a log form: the page works, and what was typed is still there", async () => {
    // The first climb in a colour makes the gym, and only then the form asks for one.
    await page.goto("/log");
    await page.getByRole("radio", { name: "Climb", exact: true }).click();
    await page.getByLabel("Time (min)").first().fill("60");
    await page.getByRole("button", { name: /^Add blue/ }).click();
    await button("Save the climb").click();
    await button("Done").or(link("Done")).first().click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sessions" }).click();
    await link("Log a session").click();
    await page.getByRole("radio", { name: "Climb", exact: true }).click();
    await page.getByLabel("Time (min)").first().fill("77");
    await button("Gym").click();
    await link("Add or edit gyms").click();
    await at("/gyms");
    await button("Add a gym").click();
    await page.getByLabel("Name", { exact: true }).fill("The other gym");
    await page.getByLabel("Name of colour 1").fill("yellow");
    await button("Save gym").click();
    await expect(button("Add a gym")).toBeVisible();
    await link("Back").click(); // it did nothing: the open sheet of the hidden page took every tap
    await at("/log");
    await expect(page.getByLabel("Time (min)").first()).toHaveValue("77");
    await button("Gym").click();
    await expect(page.getByRole("dialog").getByText("The other gym")).toBeVisible(); // the form asked for the gyms again
    await button("Close").click();
    await link("Back").click();
    await at("/sessions");
  });

  await test.step("an edit form that is left for the log forms is still open on the way back", async () => {
    await page.getByRole("button", { name: /Show details$/ }).first().click();
    await button("Edit").click();
    await link("Make a log form").click();
    await at("/templates");
    await link("Back").click();
    await at("/sessions");
    await expect(button("Save changes")).toBeVisible();
    await button("Cancel").click();
  });

  await test.step("the phone's Back in a gym closes the form first, and asks when something is not saved", async () => {
    await page.goto("/you");
    await link(/^Gyms/).click();
    await button("Add a gym").click();
    await page.goBack(); // no changes: no question
    await expect(button("Add a gym")).toBeVisible();
    await at("/gyms");
    await button("Add a gym").click();
    await page.getByLabel("Name", { exact: true }).fill("Half a gym");
    await page.goBack();
    await button("Go on").click();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Half a gym");
    await page.goBack();
    await button("Leave").click();
    await expect(button("Add a gym")).toBeVisible();
    await link("Back").click(); // no entry of the form is left in between
    await at("/you");
  });
});
