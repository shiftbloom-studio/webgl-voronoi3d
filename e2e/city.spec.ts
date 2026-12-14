// SPDX-License-Identifier: MIT
//
// The city level in the browser: buildings on the sample grove's quarters, their names, picking, the outline
// tree's third level, the morph, and the large grove.

import { type Page, expect, test } from "@playwright/test";

const violations = (page: Page) => page.evaluate(() => window.__canopy!.checkGuarantees());
const ready = async (page: Page, url = "/?motion=0") => {
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
};

/** Rectangles of every label that shows, to prove none touches another. */
const shownLabels = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[aria-hidden=true] > div")]
      .filter((el) => getComputedStyle(el).opacity !== "0" && el.textContent && el.getBoundingClientRect().width > 0)
      .map((el) => el.getBoundingClientRect())
      .map((r): [number, number, number, number] => [r.left, r.top, r.right, r.bottom]),
  );
function expectApart(rects: [number, number, number, number][]) {
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) {
      const [a, b] = [rects[i]!, rects[j]!];
      expect(a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5).toBe(false);
    }
}

/** A building with a roomy roof and leaves, away from the edge of its district, with where its roof is on screen. */
const roomy = (page: Page, region = "studio") =>
  page.evaluate((reg) => {
    const c = window.__canopy!;
    const b = [...c.layout!.buildings].filter((x) => x.region === reg && x.leaves.length > 3).sort((x, y) => y.block.roofRadius - x.block.roofRadius)[0]!;
    return { id: b.id, label: b.label, region: b.region, tuft: b.tuft, labelZoom: b.labelZoom, form: b.form };
  }, region);

/** The opacity of the names of these quarters, as drawn. */
const opacities = (page: Page, ids: string[]) =>
  page.evaluate((list) => list.map((id) => getComputedStyle(document.querySelector<HTMLElement>(`[data-topic="${id}"]`)!).opacity), ids);

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test("the sample grove has a city with every building form, and nothing hides anything", async ({ page }, info) => {
  const forms = await page.evaluate(() => [...new Set(window.__canopy!.layout!.buildings.map((b) => b.form))].sort());
  expect(forms).toEqual(["hall", "house", "row", "stepped", "tower"]);
  expect(await violations(page)).toEqual([]);
  await info.attach("city overview", { body: await page.screenshot(), contentType: "image/png" });
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(790, 300, { steps: 6 });
  await page.mouse.up();
  expect(await violations(page)).toEqual([]);
});

test("building names show from their label zoom on, on their roofs, clear of every other label", async ({ page }, info) => {
  const b = await roomy(page);
  const name = page.locator(`[data-building="${b.id}"]`);
  await expect(name).toHaveCSS("opacity", "0");
  // Fly to the building, then just past the zoom its name needs.
  await page.evaluate((x) => {
    window.__canopy!.flyTo(x.id);
    window.__canopy!.setView({ zoom: Math.max(window.__canopy!.view!.zoom, x.labelZoom * 1.02) }, false);
  }, b);
  await expect(name).toHaveCSS("opacity", "1");
  await expect(name).toHaveText(b.label);
  for (const az of [-35, 60, 200]) {
    await page.evaluate((a) => window.__canopy!.setView({ azimuth: (a * Math.PI) / 180 }, false), az);
    expectApart(await shownLabels(page));
  }
  await info.attach("building names", { body: await page.screenshot(), contentType: "image/png" });
  // Below its label zoom a name shows only where its roof holds it as the view is now, so just below it the
  // name may stay. Back at the lens camera no roof is large enough for a name, and it is gone.
  await page.evaluate(() => window.__canopy!.setView({ zoom: 1 }, false));
  await expect(name).toHaveCSS("opacity", "0");
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-building]")].filter((el) => getComputedStyle(el).opacity !== "0").length)).toBe(0);
});

test("hover gives a building hit, a click opens its district, a double click flies to it", async ({ page }) => {
  const b = await roomy(page);
  // Zoom in on the building so its roof is a target of some size, then point at the middle of the roof.
  await page.evaluate((x) => {
    window.__canopy!.flyTo(x.id);
    window.__canopy!.setView({ zoom: 5 }, false);
  }, b);
  const at = (await page.evaluate((id) => window.__canopy!.screenOf(id), b.id))!;
  await page.mouse.move(at.x, at.y);
  await expect(page.locator(".tip")).toHaveText(b.label);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBe(b.region);
  // The lens moved the camera out to the whole district. A double click on the building flies back in to it.
  const lens = await page.evaluate(() => window.__canopy!.view!.zoom);
  const again = (await page.evaluate((id) => window.__canopy!.screenOf(id), b.id))!;
  await page.mouse.dblclick(again.x, again.y);
  await expect.poll(() => page.evaluate(() => window.__canopy!.view!.zoom)).toBeGreaterThan(lens * 1.5);
  expect(await page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBe(b.region);
  expect(await violations(page)).toEqual([]);
});

test("the tooltip stays inside the view: at the right and bottom edge it flips to the other side of the pointer", async ({ page }) => {
  await page.evaluate(() => window.__canopy!.setView({ zoom: 4 }, false));
  const size = page.viewportSize()!;
  // Leaves close to the right edge and close to the bottom edge of the view.
  const spots = await page.evaluate(
    ({ width, height }) => {
      const c = window.__canopy!;
      const at = c.layout!.tufts.flatMap((t) => t.leaves).map((l) => ({ id: l.node, ...(c.screenOf(l.node) ?? { x: -1, y: -1 }) }));
      const inside = at.filter((p) => p.x > 8 && p.y > 8 && p.x < width - 3 && p.y < height - 70);
      const right = inside.filter((p) => p.x > width - 24).sort((a, b) => b.x - a.x)[0];
      const bottom = inside.filter((p) => p.y > height - 84 && p.x < width - 300).sort((a, b) => b.y - a.y)[0];
      return [right, bottom];
    },
    size,
  );
  let checked = 0;
  for (const spot of spots) {
    if (!spot) continue;
    await page.mouse.move(spot.x - 2, spot.y - 2);
    await page.mouse.move(spot.x, spot.y);
    const tip = page.locator(".tip");
    if (!(await tip.count())) continue;
    const box = (await tip.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    checked++;
    await page.mouse.move(5, 5);
  }
  expect(checked).toBeGreaterThan(0);
});

test("the lens on a district with buildings: quarter names show at once, building names where there is room", async ({ page }, info) => {
  await ready(page, "/?motion=0&focus=studio");
  expect(await violations(page)).toEqual([]);
  const quarters = await page.evaluate(() => window.__canopy!.layout!.tufts.filter((t) => t.region === "studio" && t.label).map((t) => t.id));
  expect(quarters.length).toBeGreaterThan(3);
  await expect.poll(() => opacities(page, quarters)).toEqual(quarters.map(() => "1"));
  expectApart(await shownLabels(page));
  await info.attach("lens on a district with buildings", { body: await page.screenshot(), contentType: "image/png" });
  // Zoomed in on the district, building names come up, and still nothing touches.
  await page.evaluate(() => window.__canopy!.setView({ zoom: 4 }, false));
  // Names fade in; wait until the first one is fully there.
  const shown = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-building]")].filter((el) => getComputedStyle(el).opacity === "1").length);
  await expect.poll(shown).toBeGreaterThan(0);
  expectApart(await shownLabels(page));
});

test("a large district with long names: the lens opens, and every quarter name is there once it has settled", async ({ page }, info) => {
  // 325 notes in eight quarters with two to four buildings each, and names as long as "certificates · dns".
  await ready(page, "/?dense=1");
  const quarters = await page.evaluate(() => window.__canopy!.layout!.tufts.filter((t) => t.region === "atlas" && t.label).map((t) => t.id));
  expect(quarters).toHaveLength(8);
  expect(await opacities(page, quarters)).toEqual(quarters.map(() => "0"));
  const title = (await page.locator("b", { hasText: /^atlas$/ }).boundingBox())!;
  await page.mouse.click(title.x + title.width / 2, title.y + title.height / 2);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBe("atlas");
  // The morph and the camera take under a second; then the names fade in.
  await expect.poll(() => opacities(page, quarters), { timeout: 6000 }).toEqual(quarters.map(() => "1"));
  // The layout is a lens, not the overview layout it used to fall back to: the names are sized for this camera.
  const sized = await page.evaluate(() => Math.max(...window.__canopy!.layout!.tufts.filter((t) => t.region === "atlas" && t.label).map((t) => t.labelZoom)));
  expect(sized).toBeLessThan(2);
  expectApart(await shownLabels(page));
  expect(await violations(page)).toEqual([]);
  await info.attach("lens on a large district", { body: await page.screenshot(), contentType: "image/png" });
  // Turned, a name that no longer fits its plaza hides; none ever touches another.
  for (const az of [20, 110, 250]) {
    await page.evaluate((a) => window.__canopy!.setView({ azimuth: (a * Math.PI) / 180 }, false), az);
    // Names that hide fade out where they stood: wait until they are gone.
    await page.waitForTimeout(450);
    expectApart(await shownLabels(page));
  }
});

test("districts with few topics and notes of their own: in the lens no tuft with leaves is without a name, and the names show", async ({ page }, info) => {
  // Two quarters, one of them with buildings, and twelve notes on the district itself: they sit on a quarter
  // named for them. A plain topic with a long name next to quarters with buildings is set on two lines.
  for (const [district, named] of [
    ["harbor", ["moorings", "other", "tides · charts"]],
    ["atlas", ["embeddings · cache", "other", "ranking", "vectorize · search", "wrangler · deploys"]],
  ] as const) {
    await ready(page, `/?mixed=1&motion=0&focus=${district}`);
    const tufts = await page.evaluate((d) => window.__canopy!.layout!.tufts.filter((t) => t.region === d).map((t) => ({ id: t.id, label: t.label, leaves: t.leaves.length })), district);
    expect(tufts.filter((t) => t.leaves && !t.label)).toEqual([]);
    expect(tufts.map((t) => t.label).filter(Boolean).sort()).toEqual([...named]);
    const ids = tufts.filter((t) => t.label).map((t) => t.id);
    await expect.poll(() => opacities(page, ids)).toEqual(ids.map(() => "1"));
    expectApart(await shownLabels(page));
    expect(await violations(page)).toEqual([]);
    await info.attach(`lens on ${district}`, { body: await page.screenshot(), contentType: "image/png" });
  }
});

test("zoomed in on a quarter, every building whose roof holds its name shows it", async ({ page }) => {
  await ready(page, "/?motion=0&dense=1");
  await page.evaluate(() => {
    window.__canopy!.flyTo("atlas/0");
    window.__canopy!.setView({ zoom: 6 }, false);
  });
  const due = await page.evaluate(() => window.__canopy!.layout!.buildings.filter((b) => b.tuft === "atlas/0" && b.labelZoom <= 6).map((b) => b.id));
  expect(due.length).toBeGreaterThan(0);
  const shown = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-building]")].filter((el) => getComputedStyle(el).opacity === "1").map((el) => el.dataset.building!),
    );
  await expect
    .poll(async () => {
      const names = new Set(await shown());
      return due.every((id) => names.has(id));
    })
    .toBe(true);
  // Names also show before their label zoom where the roof holds them as the view is now, and stay clear of the rest.
  expect((await shown()).length).toBeGreaterThanOrEqual(due.length);
  expectApart(await shownLabels(page));
  expect(await violations(page)).toEqual([]);
});

test("the lens morphs a district with buildings through valid frames", async ({ page }) => {
  await ready(page, "/");
  const title = page.locator("b", { hasText: /^studio$/ });
  const box = (await title.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const samples = await page.evaluate(async () => {
    const out: number[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 900) {
      await new Promise((r) => requestAnimationFrame(r));
      out.push(window.__canopy!.checkGuarantees().length);
    }
    return out;
  });
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.filter((v) => v > 0)).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus)).toBe("studio");
  expect(await violations(page)).toEqual([]);
});

test("the outline tree has a third level: district, quarter, building, note", async ({ page }) => {
  const b = await roomy(page);
  const node = await page.evaluate((id) => window.__canopy!.layout!.buildings.find((x) => x.id === id)!.leaves[0]!.node, b.id);
  await page.locator(`[data-key="region:${b.region}"] > span`).dispatchEvent("click");
  await page.locator(`[data-key="topic:${b.tuft}"] > span`).dispatchEvent("click");
  const item = page.locator(`[data-key="building:${b.id}"]`);
  await expect(item).toHaveAttribute("aria-level", "3");
  await expect(item).toHaveAttribute("aria-expanded", "false");
  await expect(item.locator("> span")).toHaveText(new RegExp(`^${b.label}, \\d+$`));
  // Keys, as the WAI-ARIA tree pattern has them: right opens, right again steps in, left steps out.
  await item.focus();
  await page.keyboard.press("ArrowRight");
  await expect(item).toHaveAttribute("aria-expanded", "true");
  const leaf = page.locator(`[data-key="node:${node}"]`);
  await expect(leaf).toHaveAttribute("aria-level", "4");
  await page.keyboard.press("ArrowRight");
  await expect(item.locator("[role=group] > [role=treeitem]").first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(item).toBeFocused();
  // Enter on a building opens its district; Enter on a note selects it.
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBe(b.region);
  await page.locator(`[data-key="node:${node}"] > span`).dispatchEvent("click");
  const label = await page.evaluate((id) => window.__data!.nodes.find((n) => n.id === id)!.label!, node);
  await expect(page.locator("[aria-live]")).toContainText(`${label}, in ${b.region}`);
});

test("flying to a note on a building opens its district, selects it, and keeps the lens on a top-level region", async ({ page }) => {
  const b = await roomy(page, "library");
  const node = await page.evaluate((id) => window.__canopy!.layout!.buildings.find((x) => x.id === id)!.leaves[0]!.node, b.id);
  await page.evaluate((id) => window.__canopy!.flyTo(id), node);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBe("library");
  expect(await page.evaluate(() => window.__canopy!.view!.zoom)).toBeGreaterThan(1.5);
  expect(await violations(page)).toEqual([]);
});

test("search, the time dial and fallen leaves work on the leaves of buildings", async ({ page }) => {
  const b = await roomy(page, "workshop");
  // Weighted hits on the notes of one building: its district grows; the same ids as a Set only dim.
  const radius = () => page.evaluate(() => window.__canopy!.layout!.regions.find((r) => r.id === "workshop")!.r);
  const before = await radius();
  await page.getByRole("searchbox", { name: "Search notes" }).fill("tools note");
  await expect.poll(radius).toBeGreaterThan(before * 1.05);
  expect(await violations(page)).toEqual([]);
  await page.getByRole("searchbox", { name: "Search notes" }).fill("");
  // The time dial hides notes on buildings without moving anything: the outline counts fewer, the layout is the same.
  const count = async () => {
    const text = await page.locator(`[data-key="building:${b.id}"] > span`).textContent();
    return Number(text!.split(", ").at(-1));
  };
  await page.locator(`[data-key="region:${b.region}"] > span`).dispatchEvent("click");
  await page.locator(`[data-key="topic:${b.tuft}"] > span`).dispatchEvent("click");
  const all = await count();
  const leavesBefore = await page.evaluate((id) => JSON.stringify(window.__canopy!.layout!.buildings.find((x) => x.id === id)!.leaves), b.id);
  await page.getByRole("slider", { name: "Time" }).fill("0.4");
  // The tree counts when a group opens: close and open the quarter again.
  await page.locator(`[data-key="topic:${b.tuft}"] > span`).dispatchEvent("click");
  await page.locator(`[data-key="topic:${b.tuft}"] > span`).dispatchEvent("click");
  expect(await count()).toBeLessThan(all);
  expect(await page.evaluate((id) => JSON.stringify(window.__canopy!.layout!.buildings.find((x) => x.id === id)!.leaves), b.id)).toBe(leavesBefore);
  await page.getByRole("slider", { name: "Time" }).fill("1");
  // A fallen note of a building lies on the ground under it: selecting it takes the view below ground.
  const fallen = await page.evaluate(() => {
    const on = new Set(window.__canopy!.layout!.buildings.flatMap((x) => x.leaves.map((l) => l.node)));
    return window.__data!.nodes.find((n) => n.state === "fallen" && on.has(n.id))!.id;
  });
  await page.evaluate((id) => window.__canopy!.flyTo(id), fallen);
  await expect(page.getByRole("slider", { name: "Depth" })).toHaveValue("1");
});

test("the large grove (5000 notes on 300 buildings) keeps every guarantee and stays fluid", async ({ page }, info) => {
  test.setTimeout(180_000);
  await ready(page, "/?motion=0&big=1");
  const size = await page.evaluate(() => {
    const l = window.__canopy!.layout!;
    return { nodes: window.__data!.nodes.length, regions: l.regions.length, quarters: l.tufts.filter((t) => t.city).length, buildings: l.buildings.length };
  });
  expect(size.nodes).toBeGreaterThan(4800);
  expect(size.buildings).toBe(300);
  expect(size.quarters).toBe(60);
  expect(await violations(page)).toEqual([]);
  await info.attach("large grove", { body: await page.screenshot(), contentType: "image/png" });
  // Frame time while the view turns: every frame draws the scene and places every label.
  const frames = await page.evaluate(async () => {
    const c = window.__canopy!;
    const times: number[] = [];
    let last = performance.now();
    for (let i = 0; i < 60; i++) {
      c.setView({ azimuth: -0.6 + i * 0.03 }, false);
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      times.push(now - last);
      last = now;
    }
    times.sort((a, b) => a - b);
    return { median: times[30]!, worst: times[59]! };
  });
  // Software WebGL on a test machine is slow; this only catches a frame that got slower by an order of magnitude.
  expect(frames.median).toBeLessThan(400);
  // A new layout with its scene, timed in the page (the plain renderer takes options directly): a new inset, then the lens.
  await ready(page, "/?motion=0&big=1&vanilla=1");
  const relayout = await page.evaluate(() => {
    const c = window.__canopy as unknown as { update(o: object): void };
    const t0 = performance.now();
    c.update({ inset: { top: 0, right: 40, bottom: 0, left: 0 } });
    const t1 = performance.now();
    c.update({ focus: "market" });
    return { inset: t1 - t0, lens: performance.now() - t1 };
  });
  expect(await page.evaluate(() => window.__canopy!.layout?.focus)).toBe("market");
  expect(await violations(page)).toEqual([]);
  const line = `frame median ${frames.median.toFixed(1)} ms, worst ${frames.worst.toFixed(1)} ms; new layout with scene ${relayout.inset.toFixed(0)} ms, into the lens ${relayout.lens.toFixed(0)} ms`;
  info.annotations.push({ type: "large grove", description: line });
  console.log(`large grove (software WebGL): ${line}`);
});
