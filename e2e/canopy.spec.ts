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
  // The test holds the page's clock, so the morph has the same frames on every machine. Left to the wall clock, a
  // check between two frames takes longer than a frame does, and a slow machine draws two or three frames of it.
  await page.clock.install();
  await page.goto("/");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  await page.clock.pauseAt(Date.now() + 60_000);
  const title = page.locator("b", { hasText: /^library$/ });
  const box = (await title.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  // One frame every 80 ms of the morph (the handle checks the frame on screen mid-morph), until it has ended.
  const samples: { k: number; violations: number }[] = [];
  for (let step = 0; step < 12; step++) {
    await page.clock.fastForward(80);
    samples.push(await page.evaluate(() => ({ k: window.__canopy!.frame!.k, violations: window.__canopy!.checkGuarantees().length })));
  }
  expect(samples.filter((s) => s.k > 0 && s.k < 1).length, "frames of the morph").toBeGreaterThan(3);
  expect(samples.at(-1)!.k, "the morph has ended").toBe(0);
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
  // The test holds the page's clock, so the second click comes at the same point of the first morph on every machine.
  await page.clock.install();
  await page.goto("/");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  await page.clock.pauseAt(Date.now() + 60_000);
  const centre = async (name: string) => {
    const b = (await page.locator("b", { hasText: new RegExp(`^${name}$`) }).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const frame = () => page.evaluate(() => ({ k: window.__canopy!.frame!.k, violations: window.__canopy!.checkGuarantees().length }));
  const first = await centre("library");
  await page.mouse.click(first.x, first.y);
  // Two frames into the first morph, 160 ms of its 600.
  const samples: { k: number; violations: number }[] = [];
  for (let step = 0; step < 2; step++) {
    await page.clock.fastForward(80);
    samples.push(await frame());
  }
  expect(samples.every((s) => s.k > 0 && s.k < 1), "the first morph is still running").toBe(true);
  // Clicked where the title is mid-morph: the second lens interrupts the first.
  const now = await centre("kitchen");
  await page.mouse.click(now.x, now.y);
  for (let step = 0; step < 10; step++) {
    await page.clock.fastForward(80);
    samples.push(await frame());
  }
  expect(samples.at(-1)!.k, "the second morph has ended").toBe(0);
  expect(samples.filter((s) => s.violations > 0)).toEqual([]);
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

test("long note lines in the lens get the width the heart has for them, and end where it ends", async ({ page }, info) => {
  await page.goto("/?city=0&motion=0&notes=long&focus=library");
  await page.waitForFunction(() => window.__canopy?.layout?.focus === "library");
  const items = page.locator("[data-node]:visible");
  await expect(items.first()).toBeVisible();
  for (const az of [-35, 90, 200]) {
    await page.evaluate((a) => window.__canopy!.setView({ azimuth: (a * Math.PI) / 180 }, false), az);
    await page.waitForTimeout(50);
    const lines = await page.evaluate(() => {
      const list = document.querySelector<HTMLElement>("[data-node]")!.parentElement!;
      const box = (el: HTMLElement) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, cut: el.scrollWidth > el.clientWidth };
      };
      return {
        rects: [...list.children].filter((el) => el.getBoundingClientRect().width > 0).map((el) => box(el as HTMLElement)),
        // Every other label that shows: titles, topic names, hub names.
        others: [...list.parentElement!.children].filter((el) => el !== list && getComputedStyle(el).opacity !== "0" && el.textContent && el.getBoundingClientRect().width > 0).map((el) => box(el as HTMLElement)),
      };
    });
    expect(lines.rects.length).toBeGreaterThan(2);
    // Every label is longer than its line, so every line is cut, and at least one line is longer than the 220 px
    // a line used to end at, whatever room the heart had.
    expect(lines.rects.every((b) => b.cut)).toBe(true);
    expect(Math.max(...lines.rects.map((b) => b.right - b.left))).toBeGreaterThan(240);
    // The lines differ: the heart is widest at its middle.
    expect(new Set(lines.rects.map((b) => Math.round(b.right - b.left))).size).toBeGreaterThan(1);
    // No line reaches a name outside the heart.
    for (const a of lines.rects) for (const b of lines.others) expect(a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5, "a line on another label").toBe(false);
  }
  expect(await violations(page)).toEqual([]);
  await info.attach("lens with long note lines", { body: await page.screenshot(), contentType: "image/png" });
});

test("a lens open from the start gets its camera at once", async ({ page }) => {
  await page.goto("/?motion=0&focus=home");
  await page.waitForFunction(() => window.__canopy?.layout?.focus === "home");
  const lens = await page.evaluate(() => ({ view: window.__canopy!.view!, maxTilt: window.__canopy!.layout!.params.maxTilt }));
  expect(lens.view.tilt).toBeCloseTo(lens.maxTilt, 5);
  expect(lens.view.zoom).toBeGreaterThan(1);
  expect(await violations(page)).toEqual([]);
});

test("a lens that folds regions into the group opens and closes in one movement", async ({ page }) => {
  // The test holds the page's clock while the lens moves, so both morphs have the same frames on every machine.
  await page.clock.install();
  // On a narrow window the other titles leave the lens no room, and the smallest regions fold while it is open.
  const ids = () => page.evaluate(() => window.__canopy!.layout!.regions.map((r) => r.id).sort().join(" "));
  const centre = async (name: string) => {
    const b = (await page.locator("b", { hasText: new RegExp(`^${name}$`) }).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  // Which lenses fold depends on the fonts of the machine, and so does the width at which one does: the window
  // gets narrower until one does. The lenses are opened from the lowest on the screen up, clear of the controls
  // at the top, and the first that draws other regions than the overview is taken.
  let overview = "";
  let folding: string | null = null;
  for (const width of [760, 640, 520]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/?city=0&motion=0");
    await page.waitForFunction(() => Boolean(window.__canopy?.layout));
    overview = await ids();
    // The group of folded regions has no name of its own to click.
    const names: { name: string; x: number; y: number }[] = [];
    for (const name of overview.split(" ").filter((id) => !id.startsWith("group:"))) names.push({ name, ...(await centre(name)) });
    for (const { name, x, y } of names.sort((a, b) => b.y - a.y)) {
      await page.mouse.click(x, y);
      await page.waitForFunction((id) => window.__canopy?.layout?.focus === id, name);
      const folds = (await ids()) !== overview;
      await page.getByRole("button", { name: "overview" }).click();
      await page.waitForFunction(() => !window.__canopy?.layout?.focus);
      if (!folds) continue;
      folding = name;
      break;
    }
    if (folding) break;
  }
  expect(folding, "a lens that folds on a narrow window").not.toBeNull();

  await page.goto("/?city=0");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  await page.clock.pauseAt(Date.now() + 60_000);
  /** The frame on screen: how far the morph is, and each region's share of the bed and its centre. */
  const read = () =>
    page.evaluate(() => {
      const bed = Math.PI * window.__canopy!.layout!.params.bedRadius ** 2;
      const frame = window.__canopy!.frame!;
      const regions: Record<string, [number, number, number]> = {};
      for (const r of frame.regions) {
        // The centre of the area. The mean of the corners moves when a cell gets a corner or loses one, which
        // every neighbour of a region that folds does on the last frames, without the cell going anywhere.
        let area = 0;
        let x = 0;
        let y = 0;
        r.poly.forEach((p, i) => {
          const q = r.poly[(i + 1) % r.poly.length]!;
          const cross = p[0] * q[1] - q[0] * p[1];
          area += cross / 2;
          x += (p[0] + q[0]) * cross;
          y += (p[1] + q[1]) * cross;
        });
        regions[r.id] = area ? [Math.abs(area) / bed, x / (6 * area), y / (6 * area)] : [0, r.poly[0]?.[0] ?? 0, r.poly[0]?.[1] ?? 0];
      }
      return { k: frame.k, violations: window.__canopy!.checkGuarantees().length, regions };
    });
  /** A frame every 80 ms, from the one at rest through the morph (600 ms) to the layout at rest again. */
  const sample = async () => {
    const out = [await read()];
    for (let step = 0; step < 10; step++) {
      await page.clock.fastForward(80);
      out.push(await read());
    }
    return out;
  };
  /**
   * Between two frames a region's area changes by its share of the way the morph went between them (k is the
   * morph's position; a quarter more is allowed), plus 2 % of the bed for the cells settling. Its centre moves
   * by no more than twice its share of the way, plus 6 % of the bed's radius. A region that is cut in or out
   * halfway changes by all of its area in one frame, however short that frame is.
   */
  const jumps = (frames: Awaited<ReturnType<typeof sample>>, radius: number) => {
    const first = frames[0]!.regions;
    const last = frames.at(-1)!.regions;
    const out: string[] = [];
    for (let i = 1; i < frames.length; i++) {
      const [a, b] = [frames[i - 1]!, frames[i]!];
      // The last frame of the morph and the layout at rest are the same canopy; k starts again at 0 there.
      const dk = Math.max(0, (b.k === 0 && a.k > 0 ? 1 : b.k) - a.k);
      for (const id of new Set([...Object.keys(a.regions), ...Object.keys(b.regions)])) {
        const [pa, pb] = [a.regions[id], b.regions[id]];
        const way = Math.abs((last[id]?.[0] ?? 0) - (first[id]?.[0] ?? 0));
        const step = Math.abs((pb?.[0] ?? 0) - (pa?.[0] ?? 0));
        if (step > 1.25 * dk * way + 0.02) out.push(`${id}: ${(step * 100).toFixed(1)} % of the bed in one frame (k ${a.k.toFixed(2)} to ${b.k.toFixed(2)})`);
        if (!pa || !pb || !first[id] || !last[id]) continue;
        const far = Math.hypot(last[id]![1] - first[id]![1], last[id]![2] - first[id]![2]);
        const move = Math.hypot(pb[1] - pa[1], pb[2] - pa[2]);
        if (move > 2 * dk * far + 0.06 * radius) out.push(`${id}: moved ${((move / radius) * 100).toFixed(1)} % of the radius in one frame (k ${a.k.toFixed(2)} to ${b.k.toFixed(2)})`);
      }
    }
    return out;
  };
  const radius = await page.evaluate(() => window.__canopy!.layout!.params.bedRadius);

  const at = await centre(folding!);
  await page.mouse.click(at.x, at.y);
  const opening = await sample();
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus)).toBe(folding);
  expect(await ids()).not.toBe(overview);
  expect(opening.filter((f) => f.k > 0 && f.k < 1).length, "frames of the opening morph").toBeGreaterThan(1);
  expect(opening.filter((f) => f.violations > 0)).toEqual([]);
  expect(jumps(opening, radius)).toEqual([]);

  await page.getByRole("button", { name: "overview" }).click();
  const closing = await sample();
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBeNull();
  expect(await ids()).toBe(overview);
  expect(closing.filter((f) => f.k > 0 && f.k < 1).length, "frames of the closing morph").toBeGreaterThan(1);
  expect(closing.filter((f) => f.violations > 0)).toEqual([]);
  expect(jumps(closing, radius)).toEqual([]);
});

test("closing the lens gives back the overview it was opened from", async ({ page }) => {
  const places = () => page.evaluate(() => JSON.stringify(window.__canopy!.layout!.regions.map((r) => [r.id, r.cell])));
  const overview = await places();
  for (const name of ["library", "inbox"]) {
    const title = page.locator("b", { hasText: new RegExp(`^${name}$`) });
    const box = (await title.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus)).toBe(name);
    expect(await places()).not.toBe(overview);
    await page.getByRole("button", { name: "overview" }).click();
    await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus ?? null)).toBeNull();
    // Not a layout like it: the same one, every cell where it was.
    expect(await places()).toBe(overview);
  }
  expect(await violations(page)).toEqual([]);
});

test("the frame on screen is the same object on every read while nothing moves, and a new one for a new layout", async ({ page }) => {
  const same = () =>
    page.evaluate(() => {
      const w = window as unknown as { __frame?: unknown };
      const c = window.__canopy!;
      const kept = c.frame === c.frame && c.frame === w.__frame;
      w.__frame = c.frame;
      return { kept, ids: c.frame!.regions.map((r) => r.id).join(" "), layout: c.layout!.regions.map((r) => r.id).join(" ") };
    });
  const first = await same();
  expect(first.ids).toBe(first.layout);
  expect((await same()).kept).toBe(true);
  const title = page.locator("b", { hasText: /^library$/ });
  const box = (await title.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => window.__canopy!.layout?.focus)).toBe("library");
  await page.waitForFunction(() => window.__canopy!.frame === window.__canopy!.frame);
  const opened = await same();
  expect(opened.kept).toBe(false);
  expect(opened.ids).toBe(opened.layout);
  expect((await same()).kept).toBe(true);
  // Moving the view is no new layout.
  await page.evaluate(() => window.__canopy!.setView({ zoom: 2 }, false));
  expect((await same()).kept).toBe(true);
});

test("a long title on a region that holds little is cut short in the overview, and whole where its heart has room", async ({ page }) => {
  await page.goto("/?crowded=1&motion=0");
  await page.waitForFunction(() => Boolean(window.__canopy?.layout));
  // A long title breaks onto two lines; joined again, it reads as the name it stands for.
  const titles = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[aria-hidden=true] > div > b")].map((b) => (b.textContent ?? "").replace(/-\n/g, "-").replace(/\n/g, " ")));
  const cut = await page.evaluate(() => window.__canopy!.layout!.regions.filter((r) => r.title).map((r) => ({ id: r.id, label: r.label, title: r.title! })));
  // Which names are cut depends on the fonts of the machine; several of this grove's are twenty letters long.
  expect(cut.length).toBeGreaterThan(2);
  for (const r of cut) {
    expect(r.title.endsWith("…")).toBe(true);
    expect(r.label.startsWith(r.title.slice(0, -1))).toBe(true);
  }
  // A heart that has room for the whole name as the view is now shows it; the others show the short one.
  const shown = await titles();
  const short = cut.filter((r) => !shown.includes(r.label));
  // Titles break onto two lines, so more of the long names fit whole; at least one is still cut short.
  expect(short.length).toBeGreaterThan(0);
  for (const r of short) expect(shown).toContain(r.title);
  expect(await violations(page)).toEqual([]);

  // Zoomed in, every heart is four times as wide on screen and holds the whole name.
  await page.evaluate(() => window.__canopy!.setView({ zoom: 4 }, false));
  const missing = async (want: (r: (typeof cut)[number]) => string, of = cut) => {
    const now = await titles();
    return of.filter((r) => !now.includes(want(r))).map((r) => r.id);
  };
  await expect.poll(() => missing((r) => r.label)).toEqual([]);
  for (const text of await titles()) expect(text.endsWith("…")).toBe(false);
  // And each sits inside its own heart: no two titles touch.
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

  // Back at the overview the names are short again.
  await page.evaluate(() => window.__canopy!.setView({ zoom: 1 }, false));
  await expect.poll(() => missing((r) => r.title, short)).toEqual([]);

  // In the lens the opened region has its whole name at once; the others keep the short one.
  const first = short[0]!;
  await page.goto(`/?crowded=1&motion=0&focus=${first.id}`);
  await page.waitForFunction((id) => window.__canopy?.layout?.focus === id, first.id);
  expect(await titles()).toContain(first.label);
  expect(await violations(page)).toEqual([]);
});
