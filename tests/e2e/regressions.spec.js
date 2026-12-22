import { expect, test } from "@playwright/test";
import { Player, watchForErrors } from "./helpers/player.js";

/**
 * Defects found by a code review of 2.15.0 and fixed in 2.16.0. None of them
 * was covered, and several had been broken for a long time without anyone
 * noticing, because each failed silently: a message that never appeared, a
 * setting that did nothing, a list that was not saved.
 */

const ADMIN = { user: "admin", pass: "password" }; // wp-env defaults

async function login(page) {
  await page.goto("/wp-login.php");
  await page.fill("#user_login", ADMIN.user);
  await page.fill("#user_pass", ADMIN.pass);
  await page.click("#wp-submit");
  await expect(page.locator("#wpadminbar")).toBeVisible();
}

test.describe("Messages over the cover", () => {
  // The player appended its messages to an element that is not in the markup,
  // so none of them was ever shown.
  test("sharing confirms that the link was copied", async ({ page }) => {
    await page.goto("/player-page/");
    const player = new Player(page);

    await player.openMoreMenu();
    await player.shareItem.click();

    await expect(player.shareFeedback).toBeVisible();
    await expect(player.shareFeedback).toHaveText(/Link copied/);
  });

  test("a track that cannot be loaded says so", async ({ page }) => {
    await page.route("**/track2.wav", (route) => route.abort());
    await page.goto("/player-page/");
    const player = new Player(page);

    // Not selectTrack(): that waits for playback, which is what must not happen
    await player.trackList.nth(1).click();

    await expect(player.errorFeedback).toBeVisible();
    await expect(player.errorFeedback).not.toHaveText(/undefined/);
  });
});

test.describe("Share links", () => {
  // Headless Chromium has no Web Share API; this stand-in records what the
  // player would hand to the system's share sheet.
  async function recordShares(page) {
    await page.addInitScript(() => {
      window.__shared = [];
      navigator.share = (data) => {
        window.__shared.push(data);
        return Promise.resolve();
      };
    });
  }

  async function sharedUrl(page, player) {
    await player.openMoreMenu();
    await player.shareItem.click();
    await page.waitForFunction(() => window.__shared.length > 0);
    return new URL(await page.evaluate(() => window.__shared[0].url));
  }

  test("name the playlist and the track", async ({ page }) => {
    await recordShares(page);
    await page.goto("/player-page/");
    const player = new Player(page);

    const url = await sharedUrl(page, player);
    expect(url.pathname).toBe("/player-page/");
    expect(url.searchParams.get("playlist")).toBe(await player.playlistId());
    expect(url.searchParams.get("track")).toBe("1");
    expect(url.searchParams.get("play")).toBe("1");
  });

  // With plain permalinks the query string is the page (?page_id=12).
  // Dropping it made every shared link open the front page.
  test("keep the page's own query string and replace an old share", async ({ page }) => {
    await recordShares(page);
    await page.goto("/player-page/?keep=me&track=3#top");
    const player = new Player(page);
    await expect(player.nowPlaying).toHaveText(/E2E Track Three/);

    const url = await sharedUrl(page, player);
    expect(url.searchParams.get("keep")).toBe("me");
    expect(url.searchParams.getAll("track")).toEqual(["3"]);
    expect(url.hash).toBe("");
  });

  test("move only the player they name", async ({ page }) => {
    await page.goto("/player-two-lists/");
    const second = new Player(page, ".sap-player", 1);
    const secondId = await second.playlistId();

    await page.goto(`/player-two-lists/?playlist=${secondId}&track=2&play=1`);
    const first = new Player(page, ".sap-player", 0);

    await expect(second.nowPlaying).toHaveText(/Second List Two/, { timeout: 15_000 });
    await second.waitUntilPlaying();

    // The first player used to jump to its own track 2 and start as well
    await expect(first.nowPlaying).toHaveText(/E2E Track One/);
    expect((await first.state()).paused).toBe(true);
  });
});

test.describe("Blocked browser storage", () => {
  // Reading localStorage throws when the browser blocks site data, which is
  // common for a player embedded in an iframe on another site. The first
  // read used to abort the player's start-up.
  test("the player still starts and plays", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    const errors = watchForErrors(page);

    await page.goto("/player-page/");
    const player = new Player(page);

    await expect(player.nowPlaying).toHaveText(/E2E Track One/);
    await player.play();
    await player.waitUntilPlaying();

    expect(errors).toEqual([]);
  });
});

test.describe("Playlists that are not public", () => {
  test("a protected playlist shows the password form and no player", async ({ page }) => {
    await page.goto("/playlist/e2e-protected/");

    await expect(page.locator("form.post-password-form")).toBeVisible();
    await expect(page.locator(".sap-player")).toHaveCount(0);
    // The audio URL was in the page source before the password was entered
    expect(await page.content()).not.toContain("track1.wav");
  });

  test("a protected playlist stays hidden when embedded on another page", async ({ page }) => {
    await page.goto("/player-protected/");

    await expect(page.getByText("Protected page intro.")).toBeVisible();
    await expect(page.locator(".sap-player")).toHaveCount(0);
    expect(await page.content()).not.toContain("track1.wav");
  });

  test("the embed view of a protected playlist renders no player", async ({ page }) => {
    await page.goto("/playlist/e2e-protected/?embed=1");

    await expect(page.locator(".sap-player")).toHaveCount(0);
    expect(await page.content()).not.toContain("track1.wav");
  });

  test("a draft playlist is not shown to visitors", async ({ page }) => {
    await page.goto("/player-draft/");

    await expect(page.getByText("Draft page intro.")).toBeVisible();
    await expect(page.locator(".sap-player")).toHaveCount(0);
  });

  test("a draft playlist is still previewed for its editor", async ({ page }) => {
    await login(page);
    await page.goto("/player-draft/");

    await expect(page.locator(".sap-player")).toHaveCount(1);
  });
});

test.describe("Playlist editor", () => {
  // A form without track rows sends no track field at all, and the save was
  // skipped: the last track of a playlist could not be deleted.
  test("the last track can be removed", async ({ page }) => {
    await login(page);
    await page.goto("/wp-admin/edit.php?post_type=sap_playlist");
    await page.getByRole("link", { name: "E2E Single Track", exact: true }).first().click();

    const rows = page.locator(".sap-track-row");
    await expect(rows).toHaveCount(1);
    await rows.first().locator(".sap-remove-track").click();
    await expect(rows).toHaveCount(0);

    await page.locator("#publish").click();
    await expect(page.locator("#message, .notice-success")).toBeVisible();

    // The page that comes back is rendered from what was saved
    await expect(page.locator("#sap-tracks-container")).toBeAttached();
    await expect(rows).toHaveCount(0);
  });
});

test.describe("Umami in the embed view", () => {
  // Script URL and website ID were saved by the settings page and never
  // used. ?e2e_umami=1 configures them (tests/mu-plugins/sap-e2e-umami.php).
  test("loads the configured script with its website ID", async ({ page }) => {
    await page.goto("/playlist/e2e-playlist/?embed=1&e2e_umami=1");

    const script = page.locator('script[src*="umami-stub.js"]');
    await expect(script).toHaveCount(1);
    await expect(script).toHaveAttribute("data-website-id", "e2e-website-id");

    // ...and the player reports to it
    const player = new Player(page);
    await player.play();
    await player.waitUntilPlaying();
    await page.waitForFunction(() => (window.__umamiEvents || []).some((e) => e.name === "audio-play"));
  });

  test("stays out of the embed view while tracking is off", async ({ page }) => {
    await page.goto("/playlist/e2e-playlist/?embed=1");

    await expect(page.locator(".sap-player")).toHaveCount(1);
    await expect(page.locator("script[data-website-id]")).toHaveCount(0);
  });

  test("is not added to a page of the site itself", async ({ page }) => {
    await page.goto("/player-page/?e2e_umami=1");

    await expect(page.locator(".sap-player")).toHaveCount(1);
    await expect(page.locator('script[src*="umami-stub.js"]')).toHaveCount(0);
  });
});
