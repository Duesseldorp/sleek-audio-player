import { expect, test } from "@playwright/test";
import { Player, watchForErrors, watchPluginAssets } from "./helpers/player.js";

test.describe("Cover loading", () => {
  // Every cover used to load eagerly. On the production playlist that was
  // eleven images of ~260 KB - about 2.9 MB - for the one that is on screen.
  test("only the cover on screen loads eagerly", async ({ page }) => {
    await page.goto("/player-page/");
    const covers = page.locator(".sap-player").first().locator(".sap-cover-slide img");

    await expect(covers).toHaveCount(3);
    await expect(covers.nth(0)).toHaveAttribute("loading", "eager");
    await expect(covers.nth(0)).toHaveAttribute("fetchpriority", "high");
    await expect(covers.nth(1)).toHaveAttribute("loading", "lazy");
    await expect(covers.nth(2)).toHaveAttribute("loading", "lazy");
  });

  // Lazy alone would make a swipe reveal a blank slide, so the reachable
  // neighbours are fetched ahead of time - the same idea as the audio preload.
  // Asserted per slide rather than by counting: what matters is which cover is
  // ready, and a count also has to track every slide warmed earlier.
  test("the reachable neighbours are warmed, the rest are not", async ({ page }) => {
    await page.goto("/player-page/");
    const player = page.locator(".sap-player").first();
    const cover = (n) => player.locator(".sap-cover-slide").nth(n).locator("img");

    // On the first track its one neighbour is ready, the far one is not
    await expect(cover(1)).toHaveAttribute("data-sap-warmed", "1");
    await expect(cover(2)).not.toHaveAttribute("data-sap-warmed", "1");

    // Moving on brings the next one within reach, so it is fetched too
    await player.locator(".sap-next").click();
    await expect(cover(2)).toHaveAttribute("data-sap-warmed", "1");
  });
});

test.describe("Asset loading", () => {
  // Regression test for 2.5.0: before conditional loading, ~200 KB of plugin
  // JS/CSS was requested on every page of the site.
  test("a page without a player loads zero plugin assets", async ({ page }) => {
    const assets = watchPluginAssets(page);
    const errors = watchForErrors(page);

    await page.goto("/no-player-page/");
    await page.waitForLoadState("networkidle");

    expect(assets).toEqual([]);
    expect(errors).toEqual([]);
    await expect(page.locator(".sap-player")).toHaveCount(0);
  });

  test("a page with a player loads exactly one script and one stylesheet", async ({ page }) => {
    const assets = watchPluginAssets(page);

    await page.goto("/player-page/");
    await page.waitForLoadState("networkidle");

    const scripts = assets.filter((url) => url.includes(".js"));
    const styles = assets.filter((url) => url.includes(".css"));

    expect(scripts.length).toBe(1);
    expect(styles.length).toBe(1);
    // SCRIPT_DEBUG is off in .wp-env.json, so the minified build must be served
    expect(scripts[0]).toContain("player.min.js");
    expect(styles[0]).toContain("player.min.css");
  });

  test("mini layout renders and plays", async ({ page }) => {
    const errors = watchForErrors(page);
    await page.goto("/player-mini/");
    const player = new Player(page);

    await expect(player.root).toHaveClass(/sap-mini/);
    await player.play();
    await player.waitUntilPlaying();

    expect(errors).toEqual([]);
  });

  test("playlist page renders its own player and JSON-LD", async ({ page }) => {
    await page.goto("/playlist/e2e-playlist/");
    await expect(page.locator(".sap-player")).toBeVisible();

    const schema = await page
      .locator('script[type="application/ld+json"]')
      .first()
      .textContent();
    expect(schema).toContain("MusicPlaylist");
    expect(schema).toContain("E2E Track One");
  });
});

test.describe("Database load", () => {
  // ?e2e_queries=1 makes tests/mu-plugins/sap-e2e-queries.php report how many
  // queries of the request touched the plugin's themes table. Until 2.16.1 a
  // page without a player ran two: one asking whether the table exists and
  // one loading the active colour scheme.
  async function themeQueries(page, path) {
    await page.goto(path + "?e2e_queries=1");
    const meta = page.locator('meta[name="sap-e2e-theme-queries"]');
    await expect(meta, "the query counter did not run").toHaveCount(1);
    return Number(await meta.getAttribute("content"));
  }

  test("a page without a player does not query the themes table", async ({ page }) => {
    expect(await themeQueries(page, "/no-player-page/")).toBe(0);
  });

  test("a page with a player reads its colour scheme with one query", async ({ page }) => {
    expect(await themeQueries(page, "/player-page/")).toBe(1);
    // ...and the scheme still arrives: the inline CSS carries its variables
    const css = await page.locator("#sleek-audio-player-inline-css").textContent();
    expect(css).toContain("--sap-accent");
  });
});
