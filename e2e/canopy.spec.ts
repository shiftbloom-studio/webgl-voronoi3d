// SPDX-License-Identifier: MIT
//
// Mounts the React component in the playground and checks the guarantees after every kind of input.

import { type Page, expect, test } from "@playwright/test";

const violations = (page: Page) => page.evaluate(() => window.__canopy!.checkGuarantees());

test.beforeEach(async ({ page }) => {
  await page.goto("/?motion=0");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
});

test("nothing hides anything after drag, zoom, lens and search", async ({ page }, info) => {
  expect(await violations(page)).toEqual([]);
  await info.attach("overview", { body: await page.screenshot(), contentType: "image/png" });

  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(820, 260, { steps: 8 });
  await page.mouse.up();
  expect(await violations(page)).toEqual([]);
  await info.attach("turned", { body: await page.screenshot(), contentType: "image/png" });

  await page.mouse.move(700, 420);
  await page.mouse.wheel(0, -700);
  expect(await violations(page)).toEqual([]);
  await info.attach("zoomed", { body: await page.screenshot(), contentType: "image/png" });

  await page.evaluate(() => window.__canopy!.resetView());
  const title = page.locator("b", { hasText: /^library$/ });
  const box = (await title.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus)).toBe("library");
  expect(await violations(page)).toEqual([]);
  await info.attach("lens", { body: await page.screenshot(), contentType: "image/png" });

  await page.getByRole("searchbox", { name: "Search notes" }).fill("note 1");
  await expect(page.locator("span", { hasText: /hits?$/ }).first()).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await info.attach("search", { body: await page.screenshot(), contentType: "image/png" });
});

test("the outline tree mirrors the grove and drives the lens", async ({ page }) => {
  const tree = page.getByRole("tree");
  await expect(tree.getByRole("treeitem").first()).toBeAttached();
  const first = tree.locator("[role=treeitem][tabindex='0']");
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Enter");
  const focused = await page.evaluate(() => window.__canopy!.layout?.focus);
  expect(focused).toBeTruthy();
  await expect(page.locator("[aria-live]")).toContainText(/items? in \d+ topics?/);
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBeNull();
});

test("labels never overlap on screen", async ({ page }) => {
  for (const az of [0, 60, 140, 250]) {
    await page.evaluate((a) => window.__canopy!.setView({ azimuth: (a * Math.PI) / 180 }, false), az);
    const rects = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[aria-hidden=true] > div")]
        .filter((el) => getComputedStyle(el).opacity !== "0" && el.textContent)
        .map((el) => el.getBoundingClientRect())
        .map((r): [number, number, number, number] => [r.left, r.top, r.right, r.bottom]),
    );
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const [a, b] = [rects[i]!, rects[j]!];
        expect(a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5).toBe(false);
      }
  }
});

test("an equal search passed again keeps the view", async ({ page }) => {
  await page.goto("/?motion=0&vanilla=1");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  const zoomAfter = (ids: string[]) =>
    page.evaluate((hits) => {
      const c = window.__canopy as unknown as { update(o: { highlight: Set<string> }): void; view: { zoom: number } };
      c.update({ highlight: new Set(hits) });
      return c.view.zoom;
    }, ids);
  expect(await zoomAfter(["home/preferences#0"])).toBe(1);
  await page.evaluate(() => window.__canopy!.setView({ zoom: 3 }, false));
  // A new Set with the same hits, as a parent re-render would pass it: no relayout, no jump back to the overview.
  expect(await zoomAfter(["home/preferences#0"])).toBe(3);
  expect(await zoomAfter(["home/preferences#1"])).toBe(1);
});

test("the lens morphs, and nothing hides anything on any frame of it", async ({ page }, info) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  const title = page.locator("b", { hasText: /^library$/ });
  const box = (await title.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  // Sample the frames on screen while the canopy moves (the handle checks the current frame mid-morph).
  const samples = await page.evaluate(async () => {
    const out: { t: number; violations: number }[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 900) {
      await new Promise((r) => requestAnimationFrame(r));
      out.push({ t: performance.now() - t0, violations: window.__canopy!.checkGuarantees().length });
    }
    return out;
  });
  expect(samples.length).toBeGreaterThan(3);
  expect(samples.filter((s) => s.violations > 0)).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus)).toBe("library");
  await info.attach("lens after morph", { body: await page.screenshot(), contentType: "image/png" });
});

test("weighted search hits open the canopy where they are", async ({ page }) => {
  const radius = () => page.evaluate(() => window.__canopy!.layout!.regions.find((r) => r.id === "kitchen")!.r);
  const before = await radius();
  await page.getByRole("searchbox", { name: "Search notes" }).fill("recipes");
  await expect.poll(radius).toBeGreaterThan(before * 1.1);
  expect(await violations(page)).toEqual([]);
});

test("below ground: hubs on junctions, names never overlap, a click selects a hub", async ({ page }, info) => {
  await page.goto("/?motion=0&depth=1");
  await page.waitForFunction(() => Boolean(window.__canopy?.rhizome));
  expect((await page.evaluate(() => window.__canopy!.rhizome!.hubs.length)) > 0).toBe(true);
  for (const az of [0, 90, 200]) {
    await page.evaluate((a) => window.__canopy!.setView({ azimuth: (a * Math.PI) / 180 }, false), az);
    const rects = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[aria-hidden=true] > div")]
        .filter((el) => getComputedStyle(el).opacity !== "0" && el.textContent)
        .map((el) => el.getBoundingClientRect())
        .map((r): [number, number, number, number] => [r.left, r.top, r.right, r.bottom]),
    );
    expect(rects.length).toBeGreaterThan(11);
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const [a, b] = [rects[i]!, rects[j]!];
        expect(a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5).toBe(false);
      }
  }
  await info.attach("below ground", { body: await page.screenshot(), contentType: "image/png" });
  const hub = await page.evaluate(() => {
    const c = window.__canopy as unknown as { rhizome: { hubs: { id: string }[] }; screenOf(id: string): { x: number; y: number } | null };
    const h = c.rhizome.hubs[0]!;
    return { id: h.id, at: c.screenOf(h.id) };
  });
  expect(hub.at).not.toBeNull();
  await page.mouse.click(hub.at!.x, hub.at!.y);
  await expect(page.locator("[aria-live]")).toContainText(/shared by \d+ regions?/);
});

test("the d key toggles the depth dial", async ({ page }) => {
  await page.locator("canvas").focus();
  await page.keyboard.press("d");
  await expect(page.getByRole("slider", { name: "Depth" })).toHaveValue("1");
  await page.keyboard.press("d");
  await expect(page.getByRole("slider", { name: "Depth" })).toHaveValue("0");
});

test("the time dial hides what has not grown yet, without moving anything", async ({ page }, info) => {
  const polys = () => page.evaluate(() => JSON.stringify(window.__canopy!.layout!.regions.map((r) => r.poly)));
  const before = await polys();
  await page.getByRole("slider", { name: "Time" }).fill("0.2");
  // Nothing moves while scrubbing: the layout is the same.
  expect(await polys()).toBe(before);
  const late = await page.evaluate(() => {
    const n = window.__data!.nodes.find((x) => (x.t ?? 0) > 0.6 && x.state !== "fallen" && x.region.startsWith("library"))!;
    const at = (window.__canopy as unknown as { screenOf(id: string): { x: number; y: number } | null }).screenOf(n.id)!;
    return { label: n.label!, at };
  });
  await page.mouse.click(late.at.x, late.at.y);
  // A leaf that has not grown yet cannot be picked: the click lands on its tuft (the lens) or on a grown neighbour, never on the note.
  const live = page.locator("[aria-live]");
  await expect(live).not.toBeEmpty();
  await expect(live).not.toContainText(`${late.label},`);
  await info.attach("time 0.2", { body: await page.screenshot(), contentType: "image/png" });
  expect(await violations(page)).toEqual([]);
});

test("the outline tree lists the hubs below ground and takes the view down to one", async ({ page }) => {
  await page.goto("/?motion=0");
  await page.waitForFunction(() => Boolean(window.__canopy?.rhizome));
  const below = page.getByRole("treeitem", { name: /^Below ground, \d+$/ });
  await below.focus();
  await page.keyboard.press("ArrowRight");
  await expect(below).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("[aria-live]")).toContainText(/shared by \d+ regions?/);
  await expect(page.getByRole("slider", { name: "Depth" })).toHaveValue("1");
});

test("selecting a fallen leaf takes the view below ground, where it lies", async ({ page }) => {
  await page.goto("/?motion=0");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  const fallen = await page.evaluate(() => {
    const layout = window.__canopy!.layout!;
    const n = window.__data!.nodes.find((x) => x.state === "fallen" && layout.tufts.some((t) => t.label && t.leaves.some((l) => l.node === x.id)))!;
    const t = layout.tufts.find((x) => x.leaves.some((l) => l.node === n.id))!;
    return { id: n.id, label: n.label!, region: t.region, tuft: t.id };
  });
  await page.locator(`[data-key="region:${fallen.region}"] > span`).dispatchEvent("click");
  await page.locator(`[data-key="topic:${fallen.tuft}"] > span`).dispatchEvent("click");
  await page.locator(`[data-key="node:${fallen.id}"] > span`).dispatchEvent("click");
  await expect(page.locator("[aria-live]")).toContainText(`${fallen.label},`);
  await expect(page.getByRole("slider", { name: "Depth" })).toHaveValue("1");
});

test("a second lens mid-morph hands over the moving canopy, and nothing hides anything on any frame", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  const centre = async (name: string) => {
    const b = (await page.locator("b", { hasText: new RegExp(`^${name}$`) }).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const first = await centre("library");
  await page.mouse.click(first.x, first.y);
  await page.waitForTimeout(120);
  // Clicked where the title is mid-morph: the second lens interrupts the first.
  const now = await centre("kitchen");
  await page.mouse.click(now.x, now.y);
  const samples = await page.evaluate(async () => {
    const out: number[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 900) {
      await new Promise((r) => requestAnimationFrame(r));
      out.push(window.__canopy!.checkGuarantees().length);
    }
    return out;
  });
  // On a slow runner the first painted frame can already be past the morph; every frame that was drawn must hold.
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.filter((v) => v > 0)).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus)).toBe("kitchen");
  expect(await violations(page)).toEqual([]);
});

test("the lens lists the region's notes in its heart, clear of every other label, and a click selects one", async ({ page }, info) => {
  const title = page.locator("b", { hasText: /^home$/ });
  const box = (await title.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => window.__canopy?.layout?.focus === "home");
  const items = page.locator("[data-node]:visible");
  await expect(items.first()).toBeVisible();
  // The camera moved in and tilted as far as the guarantees allow.
  const lens = await page.evaluate(() => ({ view: window.__canopy!.view!, maxTilt: window.__canopy!.layout!.params.maxTilt }));
  expect(lens.view.tilt).toBeCloseTo(lens.maxTilt, 5);
  expect(lens.view.zoom).toBeGreaterThan(1);
  expect(await items.count()).toBeGreaterThan(1);
  expect(await violations(page)).toEqual([]);
  for (const az of [0, 90, 200]) {
    await page.evaluate((a) => window.__canopy!.setView({ azimuth: (a * Math.PI) / 180 }, false), az);
    const rects = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[aria-hidden=true] > div")]
        .filter((el) => getComputedStyle(el).opacity !== "0" && el.textContent && el.getBoundingClientRect().width > 0)
        .map((el) => el.getBoundingClientRect())
        .map((r): [number, number, number, number] => [r.left, r.top, r.right, r.bottom]),
    );
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const [a, b] = [rects[i]!, rects[j]!];
        expect(a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5).toBe(false);
      }
  }
  await info.attach("lens with reading list", { body: await page.screenshot(), contentType: "image/png" });
  const first = items.first();
  const label = (await first.textContent())!;
  await first.click();
  await expect(page.locator("[aria-live]")).toContainText(`${label}, in home`);
  // Escape steps back one thing at a time: the hover (the pointer is still on the list), the selection, the lens.
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBeNull();
  await expect(page.locator("[data-node]")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__canopy!.view!.zoom)).toBe(1);
});

test("a lens open from the start gets its camera at once", async ({ page }) => {
  await page.goto("/?motion=0&focus=home");
  await page.waitForFunction(() => window.__canopy?.layout?.focus === "home");
  const lens = await page.evaluate(() => ({ view: window.__canopy!.view!, maxTilt: window.__canopy!.layout!.params.maxTilt }));
  expect(lens.view.tilt).toBeCloseTo(lens.maxTilt, 5);
  expect(lens.view.zoom).toBeGreaterThan(1);
  expect(await violations(page)).toEqual([]);
});
