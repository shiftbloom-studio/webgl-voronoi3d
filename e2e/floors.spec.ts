// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";

test("floors turn by key, switch and prop, and nothing is hidden on any of them", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?motion=0&floors=1");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  const state = () => page.evaluate(() => ({ floor: window.__canopy!.floor, wrong: window.__canopy!.checkGuarantees() }));
  expect(await state()).toEqual({ floor: "notes", wrong: [] });

  await page.locator("canvas").focus();
  await page.keyboard.press("PageUp");
  await expect.poll(state).toEqual({ floor: "summaries", wrong: [] });
  await page.getByRole("button", { name: /Key statements/ }).click();
  await expect.poll(state).toEqual({ floor: "statements", wrong: [] });

  await page.getByRole("button", { name: /Below ground/ }).click();
  await expect(page.getByRole("slider", { name: "Depth" })).toHaveValue("1");
  const line = await page.evaluate(() => {
    const id = window.__canopy!.metro!.lines[0]!.id;
    return window.__canopy!.screenOf(id)!;
  });
  await page.mouse.click(line.x, line.y);
  await expect(page.locator("[aria-live]")).toContainText(/shared by \d+ regions?/);

  // The playground's own bar lies over this end of the switch.
  await page.getByRole("button", { name: /^Notes/ }).press("Enter");
  await expect.poll(state).toEqual({ floor: "notes", wrong: [] });
  await expect(page.getByRole("slider", { name: "Depth" })).toHaveValue("0");
  expect(errors).toEqual([]);
});
