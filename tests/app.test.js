// Behaviour tests for the whole app, run in headless Chromium against the
// real page with Firebase replaced by an in-memory fake (helpers/).
//
// These are written against what a person sees and what gets written to the
// database — element text, classes, database paths — never against internal
// function names, so they survive any reorganisation of the code.
//
// Every scenario that earlier sessions verified by hand-built throwaway
// harnesses lives here now, so it is re-checked on every change.

import { createHash } from "node:crypto";
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup, teardown, openApp, T0, MIN } from "./helpers/harness.js";

before(setup);
after(teardown);

let app;
afterEach(async () => {
  if (app) {
    const errors = app.errors.map(String);
    await app.close();
    app = null;
    assert.deepEqual(errors, [], "page threw an uncaught error");
  }
});

const timerState = (overrides) =>
  JSON.stringify({
    duration: 45 * MIN, remainingAtStart: 45 * MIN, startedAt: null, running: false,
    logged: false, zeroAt: null, categoryLabel: "", lastTickAt: null, ...overrides,
  });

async function goTo(app, view) {
  await app.page.locator("#" + view + "Nav").click();
  await app.page.locator("#" + view + "View").waitFor({ state: "visible" });
}

// ---------------------------------------------------------------- boot

describe("boot and identity", () => {
  it("asks for a role when none is set", async () => {
    app = await openApp({ role: null });
    const body = await app.page.locator("body").textContent();
    assert.match(body, /\?me=santi/);
    app.errors.length = 0; // the thrown "No role set" is the intended stop
  });

  it("renders for santi, facing kristina", async () => {
    app = await openApp();
    assert.equal(await app.text("timerDisplay"), "25:00");
    assert.equal(await app.text("stageLabel"), "Focus");
    assert.equal(await app.text("presenceName"), "Kristina");
    assert.equal(await app.text("presenceState"), "not working");
    assert.equal(await app.text("composeTo"), "Kristina");
    assert.match(await app.text("uidDebug"), /santi · uid /);
  });

  it("remembers the role without the query string", async () => {
    app = await openApp({ role: "kristina" });
    await app.page.goto(app.page.url().split("?")[0]);
    await app.run(50);
    assert.equal(await app.text("presenceName"), "Santi");
  });

  it("registers the disconnect handler for its own slot", async () => {
    app = await openApp();
    const w = (await app.writes()).find((x) => x.op === "onDisconnect.update");
    assert.deepEqual(w, { op: "onDisconnect.update", path: "room/santi", value: { running: false } });
  });
});

// ---------------------------------------------------------------- compact timer

describe("compact timer", () => {
  it("docks under presence and keeps the same countdown when expanded", async () => {
    app = await openApp();
    const toggle = app.page.getByRole("button", { name: "Compact timer" });
    const card = app.page.locator(".timer-card");
    const full = await card.boundingBox();
    await app.setDuration(1);
    await app.click("startBtn");
    await toggle.focus();
    await toggle.press("Enter");

    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    assert.equal(await app.page.locator("#pauseBtn").isVisible(), false);
    const presence = await app.page.locator("#presenceWidget").boundingBox();
    const compact = await card.boundingBox();
    assert.ok(compact.y >= presence.y + presence.height);
    assert.equal(compact.x, presence.x);
    assert.equal(compact.width, presence.width);
    assert.equal(compact.height, presence.height);
    assert.ok(compact.height < full.height / 2);

    await app.run(20_000);
    assert.equal(await app.text("timerDisplay"), "0:40");
    assert.equal(await app.text("stageLabel"), "Focusing");
    await toggle.press("Enter");
    assert.equal(await toggle.getAttribute("aria-pressed"), "false");
    assert.equal(await app.page.locator("#pauseBtn").isVisible(), true);
    assert.equal(await app.text("timerDisplay"), "0:40");
  });

  it("keeps the phone remote layout", async () => {
    app = await openApp({ device: "phone" });
    assert.equal(await app.page.locator("#compactTimerToggle").isVisible(), false);
    assert.equal(await app.page.locator("#statusInput").isVisible(), true);
  });
});

// ---------------------------------------------------------------- navigation

describe("laptop navigation", () => {
  it("keeps identity on Dashboard and separates the status label from the advancing clock", async () => {
    app = await openApp();
    assert.equal(await app.page.locator("#uidDebug").isVisible(), false);
    await app.setDuration(1);
    await app.click("startBtn");
    await goTo(app, "dashboard");
    assert.equal(await app.page.locator("#uidDebug").isVisible(), true);
    await app.run(20_000); // Advance the frozen clock through the regular render interval.
    assert.equal(await app.page.locator(".timer-status-label").textContent(), "Focusing");
    assert.equal(await app.page.locator(".timer-status-clock").textContent(), "0:40 left");
    const styles = await app.page.locator("#dashboardTimerStatus").evaluate((el) => ({
      label: getComputedStyle(el.querySelector(".timer-status-label")).color,
      clock: getComputedStyle(el.querySelector(".timer-status-clock")).color,
      weight: getComputedStyle(el.querySelector(".timer-status-clock")).fontWeight,
    }));
    assert.notEqual(styles.label, styles.clock);
    assert.equal(styles.weight, "700");
    for (const [button, widget, caret] of [
      ["statsChip", "statsWidget", "chipCaret"],
      ["breakdownChip", "breakdownWidget", "breakdownCaret"],
    ]) {
      assert.equal(await app.page.locator("#" + button + " > :first-child").getAttribute("id"), caret);
      const expanded = await app.has(widget, "expanded");
      await app.click(button);
      assert.equal(await app.has(widget, "expanded"), !expanded);
    }
    await goTo(app, "timer");
    assert.equal(await app.page.locator("#uidDebug").isVisible(), false);
  });

  it("keeps one running timer alive across views and logs it once", async () => {
    app = await openApp();
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(20_000);
    assert.equal(await app.text("timerDisplay"), "0:40");

    await goTo(app, "dashboard");
    await app.run(25_000);
    assert.equal(await app.text("timerDisplay"), "0:15", "hidden timer still advances");
    assert.match(await app.text("dashboardTimerStatus"), /Focusing · 0:15 left/);
    await goTo(app, "timer");
    await app.run(20_000);
    assert.equal((await app.sessions()).length, 1);
    assert.equal(await app.text("stageLabel"), "Done");
  });

  it("preserves query parameters, deep links, and Back/Forward", async () => {
    app = await openApp();
    const deepLink = new URL(app.page.url());
    deepLink.searchParams.set("bg", "hills");
    deepLink.hash = "dashboard";
    await app.page.goto(deepLink.href);
    await app.run(50);
    await app.page.locator("#dashboardView").waitFor({ state: "visible" });
    assert.equal(new URL(app.page.url()).searchParams.get("bg"), "hills");
    assert.equal(new URL(app.page.url()).searchParams.get("me"), "santi");
    assert.equal(new URL(app.page.url()).searchParams.get("device"), "laptop");
    assert.equal(new URL(app.page.url()).hash, "#dashboard");
    await goTo(app, "timer");
    await app.page.goBack();
    await app.page.locator("#dashboardView").waitFor({ state: "visible" });
    assert.equal(await app.page.evaluate(() => document.activeElement.id), "dashboardHeading");
    await app.page.goForward();
    await app.page.locator("#timerView").waitFor({ state: "visible" });
    assert.equal(await app.page.evaluate(() => document.activeElement.id), "timerHeading");
  });

  it("keeps activity and category cards in a stable strip when notes or messages expand", async () => {
    app = await openApp();
    await goTo(app, "dashboard");
    const tops = async () => app.page.evaluate(() => [
      document.querySelector(".dashboard-activity").getBoundingClientRect().top,
      document.querySelector(".dashboard-breakdown").getBoundingClientRect().top,
    ]);
    const initial = await tops();

    await app.click("noteChip");
    assert.deepEqual(await tops(), initial, "notes expansion must not move the insight strip");
    await app.click("messageChip");
    assert.deepEqual(await tops(), initial, "messages expansion must not move the insight strip");
  });

  it("shows shared daily summaries and leaves missing history unknown", async () => {
    app = await openApp({ seedDb: { activity: {
      santi: { days: {
        "2026-09-30": { date: "2026-09-30", totalSeconds: 1800, sessionCount: 1,
          timeZone: "America/New_York", timeZones: ["America/New_York"], updatedAt: T0, coverage: "backfilled" },
      } },
      kristina: { days: {
        "2026-09-30": { date: "2026-09-30", totalSeconds: 0, sessionCount: 0,
          timeZone: "Europe/London", timeZones: ["Europe/London"], updatedAt: T0, coverage: "backfilled" },
      } },
    } } });
    await goTo(app, "dashboard");
    const cell = app.page.locator('[data-date="2026-09-30"]');
    await cell.waitFor();
    assert.match(await cell.innerText(), /30[\s\S]*30m[\s\S]*0m/);
    assert.equal(await app.page.locator('[data-date="2026-09-29"] .calendar-mine').getAttribute("aria-label"), "Santi: no shared data");
    assert.match(await app.text("calendarMineTotal"), /^30m · 1 shared day$/);
    assert.match(await app.text("calendarTheirsTotal"), /^0m · 1 shared day$/);
  });

  it("keeps legacy sessions private until timezone backfill is previewed and explicitly published", async () => {
    app = await openApp({ seedDb: { sessions: { santi: {
      old: { endedAt: T0 - 24 * 60 * MIN, elapsedSeconds: 1800, categoryKey: "thesis" },
    } } } });
    await goTo(app, "dashboard");
    assert.equal(await app.db("activity/santi/days"), null, "old sessions are not automatically shared");
    await app.page.locator(".calendar-backfill summary").click();
    await app.click("backfillPreviewButton");
    await app.page.locator("#backfillPreview:not([hidden])").waitFor();
    assert.equal(await app.db("activity/santi/days"), null, "preview performs no sharing writes");
    assert.match(await app.text("backfillPreviewText"), /1 sessions · 30m/);
    await app.click("backfillPublish");
    await app.run(100);
    assert.ok(await app.db("activity/santi/days"));
    const summaries = await app.db("activity/santi/days");
    assert.equal(Object.values(summaries).reduce((sum, day) => sum + day.totalSeconds, 0), 1800);
    assert.doesNotMatch(JSON.stringify(summaries), /categoryKey|thesis|endedAt/);
    await app.click("backfillPreviewButton");
    await app.page.locator("#backfillPreview:not([hidden])").waitFor();
    await app.click("backfillPublish");
    await app.run(100);
    const retried = await app.db("activity/santi/days");
    assert.equal(Object.values(retried).reduce((sum, day) => sum + day.totalSeconds, 0), 1800,
      "repeating a backfill must not double-count session IDs");
  });

  for (const [label, metadata] of [
    ["missing", {}], ["empty", { timeZone: "" }],
    ["whitespace", { timeZone: " " }], ["invalid", { timeZone: "Puerto Rico" }],
  ]) {
    it(`recovers Kristina's ${label} saved timezone through an explicit Puerto Rico preview`, async () => {
      const backfill = { ...metadata, from: "2026-09-30", through: "2026-09-30", policyVersion: 1, updatedAt: T0 };
      // At this instant Puerto Rico is on the next day from the browser's zone.
      const endedAt = Date.parse("2026-01-15T04:30:00Z");
      app = await openApp({ role: "kristina", seedDb: {
        sessions: { kristina: { old: { endedAt, elapsedSeconds: 1800 } } },
        activity: { kristina: { backfill } },
      } });
      await goTo(app, "dashboard");
      await app.page.locator(".calendar-backfill summary").click();
      const input = app.page.locator("#backfillTimeZone");
      assert.equal(await input.inputValue(), "America/New_York");
      assert.equal(await input.isDisabled(), false);
      await input.fill(" America/Puerto_Rico ");
      await app.click("backfillPreviewButton");
      await app.page.locator("#backfillPreview:not([hidden])").waitFor();
      assert.match(await app.text("backfillPreviewText"), /2026-01-15 through 2026-01-15/);
      assert.equal(await app.db("activity/kristina/days"), null, "recovery still requires explicit publication");
      assert.deepEqual(await app.db("activity/kristina/backfill"), backfill);
      await app.click("backfillPublish");
      await app.page.waitForFunction(() => document.getElementById("backfillStatus").textContent.startsWith("Past activity is shared"));
      assert.equal((await app.db("activity/kristina/backfill")).timeZone, "America/Puerto_Rico");
      assert.equal((await app.db("activity/kristina/days/2026-01-15")).totalSeconds, 1800);
      assert.equal(await input.isDisabled(), true);
      await app.click("backfillPreviewButton");
      await app.page.locator("#backfillPreview:not([hidden])").waitFor();
      await app.click("backfillPublish");
      await app.page.waitForFunction(() => document.getElementById("backfillStatus").textContent.startsWith("Past activity is shared"));
      assert.equal((await app.db("activity/kristina/days/2026-01-15")).totalSeconds, 1800);
    });
  }

  it("keeps a valid saved historical timezone locked and unlocks it if the reservation disappears", async () => {
    app = await openApp({ role: "kristina", seedDb: { activity: { kristina: {
      backfill: { timeZone: "America/Puerto_Rico", policyVersion: 1, updatedAt: T0 },
    } } } });
    await goTo(app, "dashboard");
    await app.page.locator(".calendar-backfill summary").click();
    const input = app.page.locator("#backfillTimeZone");
    assert.equal(await input.inputValue(), "America/Puerto_Rico");
    assert.equal(await input.isDisabled(), true);
    await app.remote("activity/kristina/backfill", null);
    assert.equal(await input.isDisabled(), false);
    assert.equal(await input.inputValue(), "America/New_York");
  });

  it("publishes only a new session's daily total, without categories or raw session fields", async () => {
    app = await openApp();
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(MIN + 500);
    await app.run(100);
    const summaries = await app.db("activity/santi/days");
    assert.ok(summaries);
    assert.equal(Object.values(summaries)[0].totalSeconds, 60);
    assert.doesNotMatch(JSON.stringify(summaries), /categoryKey|endedAt/);
  });

  it("uses the saved server timestamp even when acknowledgement is on a different client day", async () => {
    app = await openApp();
    await app.page.evaluate(() => { window.__timestampOffset = 24 * 60 * 60 * 1000; });
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(MIN + 500);
    await app.page.waitForFunction(() => !!window.__fakeDb.get("activity/santi/days/2026-10-01"));
    const days = await app.db("activity/santi/days");
    assert.equal(days["2026-10-01"].totalSeconds, 60);
    assert.equal(days["2026-09-30"], undefined);
  });

  it("retries failed new activity after reload without sharing older timezone-tagged records", async () => {
    app = await openApp({ seedDb: { sessions: { santi: {
      older: { endedAt: T0, elapsedSeconds: 100, timeZone: "UTC" },
    } } } });
    await app.page.evaluate(() => window.__fakeDb.failActivityTransactions(10));
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(MIN + 500);
    assert.equal(await app.db("activity/santi/days"), null);
    await app.page.reload();
    await app.run(100);
    await app.page.waitForFunction(() => !!window.__fakeDb.get("activity/santi/days"));
    const days = await app.db("activity/santi/days");
    assert.equal(Object.values(days).reduce((sum, day) => sum + day.totalSeconds, 0), 60);
    assert.doesNotMatch(JSON.stringify(days), /-push|older/);
  });

  it("requires a fresh preview when history changes before publication", async () => {
    app = await openApp({ seedDb: { sessions: { santi: {
      old: { endedAt: T0, elapsedSeconds: 100 },
    } } } });
    await goTo(app, "dashboard");
    await app.page.locator(".calendar-backfill summary").click();
    await app.click("backfillPreviewButton");
    await app.page.locator("#backfillPreview:not([hidden])").waitFor();
    await app.remote("sessions/santi/old", { endedAt: T0, elapsedSeconds: 200 });
    await app.click("backfillPublish");
    await app.run(100);
    assert.match(await app.text("backfillStatus"), /History changed/);
    assert.equal(await app.db("activity/santi/backfill"), null);
    assert.equal(await app.db("activity/santi/days"), null);
  });

  it("moves a shared daily total when Firebase corrects a session timestamp across midnight", async () => {
    const firstDay = "2026-09-30", nextDay = "2026-10-01";
    const record = { endedAt: T0, elapsedSeconds: 1800, categoryKey: "thesis", timeZone: "America/New_York" };
    app = await openApp({ seedDb: {
      sessions: { santi: { a: record } },
      activity: { santi: { days: {
        [firstDay]: { date: firstDay, totalSeconds: 1800, sessionCount: 1,
          timeZone: "America/New_York", timeZones: ["America/New_York"], updatedAt: T0,
          coverage: "new-sessions", applied: { [createHash("sha256").update("a").digest("hex")]: true } },
      } } },
    } });
    await app.remote("sessions/santi/a", { ...record, endedAt: T0 + 24 * 60 * MIN });
    await app.run(50);
    await app.page.waitForFunction(() => window.__fakeDb.get("activity/santi/days/2026-10-01/totalSeconds") === 1800);
    const days = await app.db("activity/santi/days");
    assert.equal(days[firstDay].totalSeconds, 0);
    assert.equal(days[firstDay].sessionCount, 0);
    assert.equal(days[nextDay].totalSeconds, 1800);
    assert.equal(days[nextDay].sessionCount, 1);
  });

  it("keeps completion visible and acknowledgeable on the dashboard", async () => {
    app = await openApp();
    await app.setDuration(1);
    await app.click("startBtn");
    await goTo(app, "dashboard");
    await app.run(MIN + 500);
    assert.equal(await app.page.locator("#completionPanel").isVisible(), true);
    assert.equal(await app.page.locator("#timerView").isVisible(), false);
    await app.click("alertDismiss");
    assert.equal(await app.page.locator("#completionPanel").isVisible(), false);
    assert.equal(await app.page.evaluate(() => document.activeElement.id), "dashboardHeading");
  });
});

// ---------------------------------------------------------------- timer

describe("timer", () => {
  it("counts down, pauses and resumes, publishing what is left", async () => {
    app = await openApp();
    await app.click("startBtn");
    await app.run(250); // the display re-renders on a 250ms loop
    assert.equal(await app.text("stageLabel"), "Focusing");
    assert.equal(await app.page.locator("#durationInput").isDisabled(), true);
    let room = await app.db("room/santi");
    assert.equal(room.running, true);
    assert.equal(room.remainingAtStart, 1500);
    assert.equal(typeof room.startedAt, "number");

    await app.fastForward(MIN - 250);
    assert.equal(await app.text("timerDisplay"), "24:00");

    await app.click("pauseBtn");
    await app.fastForward(3 * MIN);
    assert.equal(await app.text("timerDisplay"), "24:00");
    assert.equal(await app.text("stageLabel"), "Focus");
    assert.equal((await app.db("room/santi")).running, false);

    await app.click("startBtn");
    room = await app.db("room/santi");
    assert.equal(room.remainingAtStart, 1440, "resume publishes time left, not the full duration");
    assert.deepEqual(await app.sessions(), [], "pausing logs nothing");
  });

  it("ends at zero: stops, logs once, counts up, restarts cleanly", async () => {
    app = await openApp();
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(MIN + 2000);

    assert.match(await app.text("timerDisplay"), /^\+0:0[12]$/);
    assert.equal(await app.has("timerDisplay", "overrun"), true);
    assert.equal(await app.text("stageLabel"), "Done");
    assert.equal((await app.db("room/santi")).running, false);
    let s = await app.sessions();
    assert.equal(s.length, 1);
    assert.equal(s[0].elapsedSeconds, 60);
    assert.equal(s[0].categoryKey, "uncategorized");

    await app.run(10_000);
    await app.click("resetBtn");
    await app.run(250);
    assert.equal((await app.sessions()).length, 1, "reset after zero must not double-log");
    assert.equal(await app.text("timerDisplay"), "1:00");

    await app.click("startBtn");
    await app.run(MIN + 1000);
    await app.click("startBtn"); // straight out of the count-up
    await app.run(1000);
    assert.equal((await app.sessions()).length, 2);
    assert.equal(await app.text("stageLabel"), "Focusing");
    assert.equal(await app.text("timerDisplay"), "0:59");
  });

  it("logs real elapsed time on reset, and ignores a misclick", async () => {
    app = await openApp();
    await app.click("startBtn");
    await app.run(90_000);
    await app.click("resetBtn");
    assert.deepEqual((await app.sessions()).map((s) => s.elapsedSeconds), [90]);
    await app.run(250);
    assert.equal(await app.text("timerDisplay"), "25:00");

    await app.click("startBtn");
    await app.run(3000);
    await app.click("resetBtn");
    assert.equal((await app.sessions()).length, 1, "a 3s run is below the noise floor");
  });

  it("changing the duration while paused logs the pending time first", async () => {
    app = await openApp();
    await app.click("startBtn");
    await app.run(2 * MIN);
    await app.click("pauseBtn");
    await app.setDuration(10);
    assert.deepEqual((await app.sessions()).map((s) => s.elapsedSeconds), [120]);
    await app.run(300);
    assert.equal(await app.text("timerDisplay"), "10:00");
  });

  it("survives a refresh mid-session without logging", async () => {
    app = await openApp();
    await app.click("startBtn");
    await app.run(2 * MIN);
    await app.page.reload();
    await app.run(300);
    assert.equal(await app.text("stageLabel"), "Focusing");
    assert.match(await app.text("timerDisplay"), /^2[23]:5\d$|^23:00$/);
    assert.deepEqual(await app.sessions(), []);
  });
});

// ---------------------------------------------------------------- recovery

describe("recovery from a crash or reboot", () => {
  const seedTimer = (t) => ({ "timerData:santi": timerState(t), myRole: "santi" });

  it("died 10 min into a 45-min run, reopened 3h later: logs 600s", async () => {
    const startedAt = T0 - 3 * 60 * MIN - 10 * MIN;
    app = await openApp({ seedStorage: seedTimer({ running: true, startedAt, lastTickAt: startedAt + 10 * MIN }) });
    await app.run(300);
    assert.deepEqual((await app.sessions()).map((s) => s.elapsedSeconds), [600]);
    assert.equal(await app.text("timerDisplay"), "45:00");
    assert.equal(await app.text("stageLabel"), "Focus");
    assert.equal(await app.page.locator("#durationInput").isDisabled(), false);
    await app.click("startBtn");
    await app.run(250);
    assert.equal(await app.text("stageLabel"), "Focusing", "controls still work");
  });

  it("died past zero: capped at the full duration", async () => {
    const startedAt = T0 - 5 * 60 * MIN;
    app = await openApp({ seedStorage: seedTimer({ running: true, startedAt, lastTickAt: startedAt + 3 * 60 * MIN }) });
    await app.run(300);
    assert.deepEqual((await app.sessions()).map((s) => s.elapsedSeconds), [2700]);
  });

  it("ordinary refresh (fresh heartbeat): resumes, logs nothing", async () => {
    app = await openApp({ seedStorage: seedTimer({ running: true, startedAt: T0 - 2 * MIN, lastTickAt: T0 - 3000 }) });
    await app.run(300);
    assert.equal(await app.text("stageLabel"), "Focusing");
    assert.equal(await app.text("timerDisplay"), "42:59");
    assert.deepEqual(await app.sessions(), []);
  });

  it("legacy state with no heartbeat: resets cleanly, logs nothing", async () => {
    app = await openApp({ seedStorage: seedTimer({ running: true, startedAt: T0 - 3 * 60 * MIN }) });
    await app.run(6000);
    assert.equal(await app.text("stageLabel"), "Focus");
    assert.deepEqual(await app.sessions(), []);
  });

  it("crashed 3s in: below the noise floor", async () => {
    const startedAt = T0 - 60 * MIN;
    app = await openApp({ seedStorage: seedTimer({ running: true, startedAt, lastTickAt: startedAt + 3000 }) });
    await app.run(6000);
    assert.deepEqual(await app.sessions(), []);
  });

  it("clean idle state is untouched", async () => {
    app = await openApp({ seedStorage: seedTimer({ remainingAtStart: 30 * MIN }) });
    await app.run(6000);
    assert.equal(await app.text("timerDisplay"), "30:00");
    assert.deepEqual(await app.sessions(), []);
  });

  it("a recovered session keeps the established category's label and colour", async () => {
    const startedAt = T0 - 60 * MIN;
    app = await openApp({
      seedStorage: seedTimer({ running: true, startedAt, lastTickAt: startedAt + 20 * MIN, categoryLabel: "thesis" }),
      seedDb: { categories: { santi: { thesis: { label: "Thesis", color: "#6b8ca8", lastUsedAt: 1 } } } },
    });
    await app.run(300);
    const s = await app.sessions();
    assert.equal(s.length, 1);
    assert.equal(s[0].categoryKey, "thesis");
    const cat = await app.db("categories/santi/thesis");
    assert.equal(cat.label, "Thesis");
    assert.equal(cat.color, "#6b8ca8");
  });
});

// ---------------------------------------------------------------- stopwatch

describe("stopwatch", () => {
  const HOUR = 60 * MIN;
  const notifications = () => app.page.evaluate(() => window.__notifications);

  it("counts up, pauses, resumes, and logs real elapsed time on reset", async () => {
    app = await openApp();
    await app.click("modeToggle");
    await app.run(250);
    assert.equal(await app.text("modeToggle"), "\u2191 Stopwatch");
    assert.equal(await app.text("timerDisplay"), "0:00");
    assert.equal(await app.page.locator("#durationInput").isVisible(), false);
    assert.equal(await app.text("capNote"), "Stops itself at 2 hours");

    await app.click("startBtn");
    await app.run(MIN + 250); // the display re-renders on a 250ms loop
    assert.equal(await app.text("timerDisplay"), "1:00");
    assert.equal(await app.page.locator("#modeToggle").isDisabled(), true, "locked while running");
    const room = await app.db("room/santi");
    assert.equal(room.mode, "stopwatch");
    assert.equal(room.running, true);

    await app.click("pauseBtn");
    await app.fastForward(5 * MIN);
    assert.equal(await app.text("timerDisplay"), "1:00");
    await app.click("startBtn");
    await app.fastForward(HOUR);
    assert.equal(await app.text("timerDisplay"), "1:01:00");

    await app.click("resetBtn");
    await app.run(250);
    assert.deepEqual((await app.sessions()).map((s) => s.elapsedSeconds), [61 * 60]);
    assert.equal(await app.text("timerDisplay"), "0:00");
  });

  it("stops itself at two hours, logs two hours once, and alerts", async () => {
    app = await openApp();
    await typeCategory("Thesis");
    await app.click("modeToggle");
    await app.click("startBtn");
    await app.fastForward(2 * HOUR + 30_000);

    assert.equal(await app.text("timerDisplay"), "2:00:00", "holds at the cap");
    assert.equal(await app.has("timerDisplay", "overrun"), true);
    assert.equal(await app.text("stageLabel"), "Done");
    assert.equal((await app.db("room/santi")).running, false);
    assert.deepEqual((await app.sessions()).map((s) => s.elapsedSeconds), [7200]);

    const n = await notifications();
    assert.equal(n.length, 1);
    assert.equal(n[0].title, "2 hours up");
    assert.match(n[0].body, /2-hour limit \(Thesis\)/);
    assert.equal((await app.page.evaluate(() => window.__tones)).length, 2);

    await app.click("resetBtn");
    assert.equal((await app.sessions()).length, 1, "reset after the cap must not double-log");
    await app.click("startBtn"); // a fresh run from zero
    await app.run(10_250);
    assert.equal(await app.text("timerDisplay"), "0:10");
  });

  it("switching mode while paused logs the pending time and restores the minutes", async () => {
    app = await openApp({ seedStorage: { "timerData:santi": timerState({}) } });
    await app.click("startBtn");
    await app.fastForward(10 * MIN);
    await app.click("pauseBtn");
    await app.click("modeToggle");
    assert.deepEqual((await app.sessions()).map((s) => s.elapsedSeconds), [600]);
    await app.run(250);
    assert.equal(await app.text("timerDisplay"), "0:00");

    await app.click("modeToggle");
    await app.run(250);
    assert.equal(await app.text("modeToggle"), "\u2193 Countdown");
    assert.equal(await app.text("timerDisplay"), "45:00", "the countdown length survives");
    assert.equal(await app.page.locator("#durationInput").inputValue(), "45");
    assert.equal((await app.sessions()).length, 1);
  });

  it("survives a refresh mid-run", async () => {
    app = await openApp();
    await app.click("modeToggle");
    await app.click("startBtn");
    await app.fastForward(3 * MIN);
    await app.page.reload();
    await app.run(250);
    assert.equal(await app.text("modeToggle"), "\u2191 Stopwatch");
    assert.equal(await app.text("timerDisplay"), "3:00");
    assert.equal(await app.text("stageLabel"), "Focusing");
  });

  it("the other person's pill and your phone count up", async () => {
    app = await openApp();
    const now = await app.now();
    await app.remote("room/kristina", {
      running: true, mode: "stopwatch", startedAt: now - HOUR - 5000, remainingAtStart: 7200, category: "Essay",
    });
    await app.run(300);
    assert.equal(await app.text("presenceState"), "focusing on Essay · 1:00:05 \u2191");
    await app.close();

    app = await openApp({
      device: "phone",
      seedDb: { room: { santi: { running: true, mode: "stopwatch", startedAt: T0 - 90_000, remainingAtStart: 7200 } } },
    });
    await app.run(250);
    assert.equal(await app.text("timerDisplay"), "1:30");
  });
});

async function typeCategory(text) {
  await app.click("openFocusPicker");
  const search = app.page.getByRole("searchbox", { name: "Find a focus choice" });
  await search.fill(text);
  await search.press("Enter");
}

// ---------------------------------------------------------------- categories

describe("categories", () => {
  it("a session logs under its category and creates the vocabulary entry", async () => {
    app = await openApp();
    await typeCategory("Thesis");
    await app.click("startBtn");
    await app.run(MIN);
    await app.click("resetBtn");
    const s = await app.sessions();
    assert.equal(s[0].categoryKey, "thesis");
    const cat = await app.db("categories/santi/thesis");
    assert.equal(cat.label, "Thesis");
    assert.equal(cat.color, "#c1714a");
  });

  it("a typed variant snaps to the established spelling", async () => {
    app = await openApp({ seedDb: { categories: { santi: { thesis: { label: "Thesis", color: "#c1714a", lastUsedAt: 1 } } } } });
    await typeCategory("THESIS  ");
    assert.equal(await app.text("focusChoice"), "Thesis");
  });

  it("offers the two latest categories in the picker and can select either", async () => {
    app = await openApp({ seedDb: { categories: { santi: {
      thesis: { label: "Thesis", color: "#c1714a", lastUsedAt: 1 },
      tutoring: { label: "Tutoring", color: "#7a9a6e", lastUsedAt: 3 },
      reading: { label: "Reading", color: "#7a9a6e", lastUsedAt: 2 },
    } } } });
    await app.click("openFocusPicker");
    const recent = app.page.getByRole("group", { name: "Recent choices" });
    const choices = await recent.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.dataset.choice));
    assert.deepEqual(choices, ["category:tutoring", "category:reading"]);
    await recent.getByRole("button", { name: "Tutoring Category" }).click();
    assert.equal(await app.text("focusChoice"), "Tutoring");
  });

  it("changing category mid-session updates presence without restarting it", async () => {
    app = await openApp();
    await app.click("startBtn");
    const before = await app.db("room/santi");
    await app.run(MIN);
    await typeCategory("Reading");
    const room = await app.db("room/santi");
    assert.equal(room.category, "Reading");
    assert.equal(room.startedAt, before.startedAt);
  });
});

// ---------------------------------------------------------------- presence

describe("presence", () => {
  it("shows the other person's live timer and category, else 'not working'", async () => {
    app = await openApp();
    const now = await app.now();
    await app.remote("room/kristina", { running: true, startedAt: now - MIN, remainingAtStart: 1500, category: "Essay" });
    await app.run(300);
    assert.equal(await app.text("presenceState"), "focusing on Essay · 23:59");
    assert.equal(await app.has("presenceDot", "live"), true);

    await app.remote("room/kristina", { running: false, startedAt: null, remainingAtStart: 1440, category: "Essay" });
    await app.run(300);
    assert.equal(await app.text("presenceState"), "not working");
    assert.equal(await app.has("presenceDot", "live"), false);
  });
});

// ---------------------------------------------------------------- stats

describe("stats and breakdown", () => {
  const monday = T0 - 2 * 24 * 60 * MIN;
  const lastWeek = T0 - 7 * 24 * 60 * MIN;
  const seedDb = {
    sessions: { santi: {
      a: { endedAt: lastWeek, elapsedSeconds: 600, categoryKey: "thesis" },
      b: { endedAt: monday, elapsedSeconds: 3600, categoryKey: "thesis" },
      c: { endedAt: monday + 1000, elapsedSeconds: 900, categoryKey: "reading" },
      d: { endedAt: T0 - 60 * MIN, elapsedSeconds: 1800, categoryKey: "tutoring" },
      e: { endedAt: T0 - 30 * MIN, elapsedSeconds: 300, categoryKey: "email" },
    } },
    categories: { santi: {
      thesis: { label: "Thesis", color: "#c1714a", lastUsedAt: 1 },
      reading: { label: "Reading", color: "#7a9a6e", lastUsedAt: 2 },
      tutoring: { label: "Tutoring", color: "#6b8ca8", lastUsedAt: 3 },
      email: { label: "Email", color: "#b08968", lastUsedAt: 4 },
    } },
  };

  it("totals today, this week (from Monday) and all time", async () => {
    app = await openApp({ seedDb });
    await app.run(300);
    assert.equal(await app.text("chipValue"), "35m");
    assert.equal(await app.text("statToday"), "35m");
    assert.equal(await app.text("statWeek"), "1h 50m");
    assert.equal(await app.text("statAll"), "2h 0m");
    assert.equal(await app.text("statCount"), "5 sessions logged");
  });

  it("shows five categories, includes the remainder in the total, and remembers Show all across periods", async () => {
    const extra = [
      { endedAt: T0 - 5000, elapsedSeconds: 120, categoryKey: "planning" },
      { endedAt: T0 - 6000, elapsedSeconds: 60 },
    ];
    app = await openApp({ seedDb: { ...seedDb, sessions: { santi: {
      ...seedDb.sessions.santi, f: extra[0], g: extra[1],
    } } } });
    await app.run(300);
    await goTo(app, "dashboard");
    const rows = app.page.locator("#breakdownRows .cat-row .name");
    const period = (value) => app.page.locator('[data-breakdown-period="' + value + '"]');
    assert.equal(await period("week").getAttribute("aria-pressed"), "true");
    assert.equal(await app.text("breakdownTotal"), "1h 53m total");
    assert.deepEqual(await rows.allTextContents(), ["Thesis", "Tutoring", "Reading", "Email", "planning"]);
    assert.equal(await app.text("breakdownMore"), "Show 1 more · 1m");
    assert.equal(await app.page.locator("#shareBar div").count(), 6);
    const widths = await app.page.locator("#shareBar div").evaluateAll((segments) =>
      segments.reduce((sum, segment) => sum + parseFloat(segment.style.width), 0));
    assert.ok(Math.abs(widths - 100) < 0.01);

    await app.click("breakdownMore");
    assert.equal(await rows.last().textContent(), "Uncategorized");
    await period("today").click();
    assert.deepEqual(await rows.allTextContents(), ["Tutoring", "Email", "planning", "Uncategorized"]);
    assert.equal(await app.page.locator("#breakdownMore").isVisible(), false);
    await period("all").click();
    assert.equal(await rows.count(), 6);
    assert.equal(await app.text("breakdownTotal"), "2h 3m total");
    await app.click("breakdownMore");
    assert.equal(await rows.count(), 5);
  });

  it("a finished session updates the totals live", async () => {
    app = await openApp();
    await app.click("startBtn");
    await app.fastForward(10 * MIN);
    await app.click("resetBtn");
    assert.equal(await app.text("chipValue"), "10m");
    assert.equal(await app.text("statCount"), "1 session logged");
  });
});

// ---------------------------------------------------------------- shared lifetime focus

describe("shared lifetime focus", () => {
  const olderSession = { endedAt: T0 - 14 * 24 * 60 * MIN, elapsedSeconds: 3600, categoryKey: "thesis" };
  const seedDb = {
    sessions: { santi: {
      a: olderSession,
      b: { endedAt: T0 - 30 * MIN, elapsedSeconds: 600, categoryKey: "thesis" },
    } },
    categories: { santi: { thesis: { label: "Thesis", color: "#c1714a", lastUsedAt: 1 } } },
    room: { santi: { status: { text: "eating", setAt: 1 } } },
  };
  const mine = "room/santi/lifetimeFocusSeconds";
  const theirs = "room/kristina/lifetimeFocusSeconds";

  it("publishes the full log and updates after a session, removal, and undo", async () => {
    app = await openApp({ seedDb });
    assert.equal(await app.db(mine), 4200);
    assert.equal((await app.db("room/santi/status")).text, "eating");
    assert.equal(await app.db("room/santi/today"), null);
    assert.equal((await app.writes()).filter((w) => w.path === mine).length, 1);

    await app.click("startBtn");
    await app.fastForward(5 * MIN);
    await app.click("resetBtn");
    assert.equal(await app.db(mine), 4500);

    const removed = { ...olderSession, editVersion: 1, activeEdit: 1, timeEdits: {
      1: { ...olderSession, removed: true, previousEdit: 0 },
    } };
    await app.remote("sessions/santi/a", removed);
    assert.equal(await app.db(mine), 900);
    await app.remote("sessions/santi/a", { ...removed, editVersion: 2, activeEdit: 0 });
    assert.equal(await app.db(mine), 4500);
  });

  it("shows the partner lifetime total in Activity alongside the private category breakdown", async () => {
    app = await openApp({ seedDb });
    await app.remote(theirs, 4200);
    await goTo(app, "dashboard");
    assert.equal(await app.text("statPartnerLabel"), "Kristina · All time");
    assert.equal(await app.text("statPartnerTotal"), "1h 10m");
    assert.equal(await app.text("breakdownTotal"), "10m total");
    assert.deepEqual(await app.page.locator("#breakdownRows .name").allTextContents(), ["Thesis"]);
  });

  it("updates live, survives midnight, and distinguishes missing data from zero", async () => {
    app = await openApp({ time: new Date(2026, 8, 30, 23, 59).getTime() });
    assert.equal(await app.db(mine), 0);
    await goTo(app, "dashboard");
    assert.equal(await app.text("statPartnerTotal"), "—");

    await app.remote(theirs, 0);
    assert.equal(await app.text("statPartnerTotal"), "0m");
    await app.remote(theirs, 1200);
    assert.equal(await app.text("statPartnerTotal"), "20m");
    await app.run(2 * MIN);
    assert.equal(await app.text("statPartnerTotal"), "20m");
    await app.remote(theirs, 1800);
    assert.equal(await app.text("statPartnerTotal"), "30m");
  });

  it("the phone publishes nothing", async () => {
    app = await openApp({ seedDb, device: "phone" });
    await app.run(3000);
    assert.equal(await app.db(mine), null);
  });
});

// ---------------------------------------------------------------- note

describe("note", () => {
  it("saves after a pause in typing, and the chip shows the first line", async () => {
    app = await openApp();
    await goTo(app, "dashboard");
    await app.click("noteChip");
    await app.page.locator("#noteInput").fill("\ncall the bank about the transfer tomorrow\nsecond line");
    assert.equal(await app.db("notes/santi"), null, "not written on every keystroke");
    await app.run(900);
    assert.equal((await app.db("notes/santi")).text, "\ncall the bank about the transfer tomorrow\nsecond line");
    assert.equal(await app.text("noteBadge"), "call the bank about t…");
  });

  it("a remote edit waits until the box loses focus", async () => {
    app = await openApp({ seedDb: { notes: { santi: { text: "old", updatedAt: 1 } } } });
    await app.run(100);
    await goTo(app, "dashboard");
    assert.equal(await app.page.locator("#noteInput").inputValue(), "old");
    await app.click("noteChip"); // focuses the box
    await app.remote("notes/santi", { text: "from the other laptop", updatedAt: 2 });
    assert.equal(await app.page.locator("#noteInput").inputValue(), "old");
    await app.page.locator("#noteInput").blur();
    assert.equal(await app.page.locator("#noteInput").inputValue(), "from the other laptop");
  });
});

// ---------------------------------------------------------------- messages

describe("messages", () => {
  const note = (text, sentAt = 111) => ({ note: { text, sentAt } });

  it("an idle recipient can read straight away; opening writes the receipt", async () => {
    app = await openApp({ seedDb: { messages: { santi: note("hi from K") } } });
    await app.run(100);
    assert.equal(await app.text("messageBadge"), "1 message — read it");
    assert.equal(await app.has("messageIcon", "live"), true);
    assert.equal(await app.db("messages/santi/read"), null, "no receipt before opening");
    await goTo(app, "dashboard");
    assert.equal(await app.db("messages/santi/read"), null, "a hidden message does not count as read");
    await app.click("messageChip");
    assert.equal(await app.text("inboxText"), "hi from K");
    assert.equal(await app.db("messages/santi/read"), 111);
    await app.run(300);
    assert.equal(await app.text("messageBadge"), "Message");
  });

  it("stays sealed while running, unseals at zero", async () => {
    app = await openApp();
    await app.setDuration(1);
    await app.click("startBtn");
    await app.remote("messages/santi", note("for later"));
    await app.run(300);
    assert.equal(await app.text("messageBadge"), "message when you're done");
    assert.equal(await app.db("messages/santi/read"), null, "message stays unread while the dashboard is hidden");
    await goTo(app, "dashboard");
    await app.click("messageChip");
    assert.equal(await app.text("inboxText"), "Sealed until this session ends.");
    assert.equal(await app.db("messages/santi/read"), null, "no receipt while sealed");
    await app.click("messageChip"); // close it again

    await goTo(app, "timer");
    await app.run(MIN);
    assert.equal(await app.text("messageBadge"), "1 message — read it");
    assert.equal(await app.db("messages/santi/read"), null, "unsealing while the dashboard is hidden writes no receipt");
    const n = await app.page.evaluate(() => window.__notifications);
    assert.equal(n.length, 1);
    assert.match(n[0].body, /A message is waiting for you/);
    await goTo(app, "dashboard");
    assert.equal(await app.db("messages/santi/read"), null, "dashboard entry alone does not reveal the collapsed message");
    await app.click("messageChip");
    assert.equal(await app.db("messages/santi/read"), 111);
  });

  it("sending writes only the note child of the recipient's slot", async () => {
    app = await openApp();
    await goTo(app, "dashboard");
    await app.click("messageChip");
    assert.equal(await app.page.locator("#messageSend").isDisabled(), true);
    await app.page.locator("#messageInput").fill("dinner at 7?");
    await app.click("messageSend");
    const msgWrites = (await app.writes()).filter((w) => w.path.startsWith("messages"));
    assert.deepEqual(msgWrites.map((w) => w.path), ["messages/kristina/note"]);
    assert.equal(msgWrites[0].value.text, "dinner at 7?");
    assert.equal(typeof msgWrites[0].value.sentAt, "number");
    assert.equal(await app.text("messageStatus"), "waiting for Kristina");
  });

  it("a read receipt clears the compose box and says when", async () => {
    app = await openApp({ seedDb: { messages: { kristina: note("dinner at 7?", T0 - 5 * MIN) } } });
    await app.run(100);
    assert.equal(await app.page.locator("#messageInput").inputValue(), "dinner at 7?", "pending text is prefilled");
    await app.remote("messages/kristina/read", T0 - 5 * MIN);
    await goTo(app, "dashboard");
    await app.click("messageChip");
    assert.equal(await app.page.locator("#messageInput").inputValue(), "");
    assert.match(await app.text("messageStatus"), /^read \d{1,2}:\d{2}\s?[AP]M · send another$/);
  });

  it("writes a receipt only when an expanded message is visible in a visible tab", async () => {
    app = await openApp({ seedDb: { messages: { santi: note("visible only when opened") } } });
    await goTo(app, "dashboard");
    await app.page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await app.click("messageChip");
    assert.equal(await app.db("messages/santi/read"), null);
    await app.page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await app.run(50);
    assert.equal(await app.db("messages/santi/read"), 111);
  });

  it("keeps note and compose drafts through view changes", async () => {
    app = await openApp();
    await goTo(app, "dashboard");
    await app.click("noteChip");
    await app.page.locator("#noteInput").fill("draft note");
    await app.click("messageChip");
    await app.page.locator("#messageInput").fill("draft message");
    await goTo(app, "timer");
    await goTo(app, "dashboard");
    assert.equal(await app.page.locator("#noteInput").inputValue(), "draft note");
    assert.equal(await app.page.locator("#messageInput").inputValue(), "draft message");
  });
});

// ---------------------------------------------------------------- alert

describe("end-of-session alert", () => {
  it("repeats the chime until acknowledged, but sends only one notification", async () => {
    app = await openApp();
    await typeCategory("Thesis");
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(MIN + 500);
    const n = await app.page.evaluate(() => window.__notifications);
    assert.equal(n.length, 1);
    assert.equal(n[0].title, "Time's up");
    assert.equal(n[0].tag, "focus-timer-end");
    assert.equal(n[0].body, "Finished: Thesis");
    assert.deepEqual(await app.page.evaluate(() => window.__tones), [880, 1318.5]);

    assert.equal(await app.page.locator("#completionPanel").isVisible(), true);
    assert.match(await app.text("completionDetail"), /Thesis/);
    await app.run(15_000);
    // The background worker uses real time, while the deadline uses the
    // controlled page clock. Allow its next heartbeat to deliver the chime.
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal((await app.page.evaluate(() => window.__tones)).length, 4);
    assert.equal((await app.page.evaluate(() => window.__notifications)).length, 1);
    await app.click("alertDismiss");
    assert.equal(await app.page.locator("#completionPanel").isVisible(), false);
    await app.run(2 * MIN);
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal((await app.page.evaluate(() => window.__tones)).length, 4);
    assert.equal((await app.sessions()).length, 1);
  });

  it("remembers volume and lets muted sessions finish visibly without audio", async () => {
    app = await openApp();
    await goTo(app, "dashboard");
    await app.page.locator("#alertVolume").fill("0");
    assert.equal(await app.text("alertVolumeValue"), "Muted");
    await app.page.reload();
    await app.run(50);
    assert.equal(await app.page.locator("#alertVolume").inputValue(), "0");
    await app.click("alertPreview");
    await goTo(app, "timer");
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(MIN + 500);
    assert.equal(await app.page.locator("#completionPanel").isVisible(), true);
    assert.equal((await app.page.evaluate(() => window.__tones)).length, 0);
    await goTo(app, "dashboard");
    await app.page.locator("#alertVolume").fill("50");
    await app.click("alertPreview");
    assert.equal((await app.page.evaluate(() => window.__tones)).length, 2);
    assert.equal(await app.page.locator("#completionPanel").isVisible(), true);
    await app.page.locator("#alertDismiss").focus();
    await app.page.keyboard.press("Enter");
    assert.equal(await app.page.locator("#completionPanel").isVisible(), false);
  });

  it("a paused run never alerts", async () => {
    app = await openApp();
    await app.setDuration(1);
    await app.click("startBtn");
    await app.run(20_000);
    await app.click("pauseBtn");
    await app.run(2 * MIN);
    assert.equal((await app.page.evaluate(() => window.__notifications)).length, 0);
    assert.equal(await app.page.title(), "Shared Focus Timer");
  });
});

// ---------------------------------------------------------------- title flash

describe("title flash", () => {
  const ALERT = "⏰ Time's up!";
  const BASE = "Shared Focus Timer";

  // The blink is driven by a Web Worker, which runs on real time rather than
  // the test's paused clock, so it is sampled over real seconds.
  async function titlesOver(ms) {
    const seen = new Set();
    const end = Date.now() + ms;
    while (Date.now() < end) {
      seen.add(await app.page.title());
      await new Promise((r) => setTimeout(r, 100));
    }
    return seen;
  }

  async function finishSession() {
    app = await openApp();
    await app.setDuration(1);
    await app.click("startBtn");
    await app.fastForward(MIN + 500);
  }

  it("blinks, and is still blinking long after the session ended", async () => {
    await finishSession();
    assert.deepEqual(await titlesOver(2500), new Set([ALERT, BASE]));
    // Only the wall-clock gap matters. The real worker still has to blink on both sides.
    await app.fastForward(30 * MIN);
    assert.deepEqual(await titlesOver(2500), new Set([ALERT, BASE]), "no time limit");
  });

  it("continues after an unrelated click", async () => {
    await finishSession();
    await app.page.mouse.click(640, 5);
    assert.deepEqual(await titlesOver(2500), new Set([ALERT, BASE]));
  });

  it("continues after an unrelated keypress", async () => {
    await finishSession();
    await app.page.keyboard.press("Shift");
    assert.deepEqual(await titlesOver(2500), new Set([ALERT, BASE]));
  });

  it("continues when the window regains focus", async () => {
    await finishSession();
    await app.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.deepEqual(await titlesOver(2500), new Set([ALERT, BASE]));
  });

  it("continues when the tab becomes visible again", async () => {
    await finishSession();
    await app.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.deepEqual(await titlesOver(2500), new Set([ALERT, BASE]));
  });

  it("stops on Start and on Reset, however they are triggered", async () => {
    await finishSession();
    // Called directly, with no click or key event, so only the timer's own
    // "start" event can stop it.
    await app.page.evaluate(() => import("./js/timer.js").then((t) => t.start()));
    assert.deepEqual(await titlesOver(1500), new Set([BASE]));

    await app.fastForward(MIN + 500);
    assert.ok((await titlesOver(1500)).has(ALERT), "a second session flashes again");
    await app.page.evaluate(() => import("./js/timer.js").then((t) => t.reset()));
    assert.deepEqual(await titlesOver(1500), new Set([BASE]));
  });
});

// ---------------------------------------------------------------- status

describe("status", () => {
  const typeStatus = async (app, text) => {
    await app.click("myStatusChip");
    await app.page.locator("#statusInput").fill(text);
    await app.page.locator("#statusInput").press("Enter");
    await app.run(250);
  };

  it("sets a typed status in room/<me>, trimmed, with a server timestamp", async () => {
    app = await openApp();
    await typeStatus(app, "  out   with friends ");
    const status = (await app.db("room/santi")).status;
    assert.equal(status.text, "out with friends");
    assert.equal(typeof status.setAt, "number");
    assert.equal(await app.text("statusAge"), "set just now");
  });

  it("sets a preset in one tap, and the × clears it", async () => {
    app = await openApp({ device: "phone" });
    await app.page.locator(".status-preset", { hasText: "eating" }).click();
    await app.run(250);
    assert.equal((await app.db("room/santi")).status.text, "eating");
    assert.equal(await app.page.locator("#statusInput").inputValue(), "eating");

    await app.click("statusClear");
    await app.run(250);
    assert.equal(await app.db("room/santi/status"), null);
    assert.equal(await app.page.locator("#statusInput").inputValue(), "");
  });

  it("shows in the other person's pill with its age", async () => {
    app = await openApp({
      role: "kristina",
      seedDb: { room: { santi: { running: false, status: { text: "eating", setAt: T0 - 40 * MIN } } } },
    });
    await app.run(250);
    assert.equal(await app.text("presenceState"), "eating · 40m ago");

    await app.remote("room/santi/status", null);
    await app.run(250);
    assert.equal(await app.text("presenceState"), "not working");
  });

  it("is cleared by Start and hidden while the timer runs", async () => {
    app = await openApp();
    await typeStatus(app, "eating");
    await app.click("startBtn");
    await app.run(250);
    assert.equal(await app.db("room/santi/status"), null);
    assert.equal(await app.page.locator("#statusRow").isVisible(), false);

    await app.click("pauseBtn");
    await app.run(250);
    assert.equal(await app.page.locator("#statusRow").isVisible(), true);
    assert.equal(await app.page.locator("#statusInput").inputValue(), "");
  });

  it("survives the laptop publishing its timer", async () => {
    // Set from the phone; the laptop then pauses/resets, which republishes
    // every timer field.
    app = await openApp({
      seedDb: { room: { santi: { running: false, status: { text: "errands", setAt: T0 } } } },
    });
    await app.click("resetBtn");
    await app.setDuration(30);
    await app.run(250);
    assert.equal((await app.db("room/santi")).status.text, "errands");
    assert.equal(await app.page.locator("#statusInput").inputValue(), "errands");
  });
});

// ---------------------------------------------------------------- phone

describe("phone (remote) mode", () => {
  const laptopRunning = {
    running: true, startedAt: T0 - MIN + 1000, remainingAtStart: 1500, category: "Thesis",
  };

  it("hides the controls and never claims the timer", async () => {
    app = await openApp({ device: "phone" });
    await app.run(1000);
    for (const id of ["startBtn", "pauseBtn", "resetBtn", "durationInput", "modeToggle", "openFocusPicker"]) {
      assert.equal(await app.page.locator("#" + id).isVisible(), false, id + " should be hidden");
    }
    const writes = await app.writes();
    assert.equal(writes.some((w) => w.op.startsWith("onDisconnect")), false,
      "a phone must not mark you not-working when its screen locks");
    assert.equal(writes.some((w) => w.path === "room/santi" && "running" in (w.value || {})), false);
    assert.match(await app.text("uidDebug"), /santi · phone · uid/);
  });

  it("shows the laptop's running timer read-only", async () => {
    app = await openApp({ device: "phone", seedDb: { room: { santi: laptopRunning } } });
    await app.run(250);
    assert.equal(await app.text("timerDisplay"), "24:00");
    assert.equal(await app.text("stageLabel"), "Focusing");
    assert.equal(await app.text("remoteNote"), "on your laptop · Thesis");
    assert.equal(await app.page.locator("#statusRow").isVisible(), false);

    await app.remote("room/santi", { running: false, remainingAtStart: 1380 });
    await app.run(250);
    assert.equal(await app.text("timerDisplay"), "23:00");
    assert.equal(await app.text("stageLabel"), "Focus");
    assert.equal(await app.page.locator("#statusRow").isVisible(), true);
  });

  it("shows only the timer, the status and the other person", async () => {
    app = await openApp({
      device: "phone",
      seedDb: { room: { santi: { running: false, remainingAtStart: 1500 } } },
    });
    await app.run(250);
    for (const id of ["cornerDock", "noteWidget", "messageWidget"]) {
      assert.equal(await app.page.locator("#" + id).isVisible(), false, id + " should be hidden");
    }
    for (const id of ["timerDisplay", "statusInput", "statusLabel", "presenceWidget"]) {
      assert.equal(await app.page.locator("#" + id).isVisible(), true, id + " should show");
    }
    assert.equal(await app.page.locator(".status-preset").count(), 5);
  });
});

// ---------------------------------------------------------------- wallpapers

describe("wallpapers", () => {
  it("loads the watercolor illustration and glass without design-study controls", async () => {
    app = await openApp();
    await app.page.goto(app.page.url().split("?")[0] + "?me=santi&device=laptop&bg=rain");
    await app.run(250);
    assert.equal(await app.page.locator(".rain-study").isVisible(), true);
    assert.equal(await app.page.locator(".rain-phone").isVisible(), false);
    assert.ok(await app.page.locator(".rain-still-drops use").count() > 100);
    assert.ok(await app.page.locator(".rain-slide").count() > 0);
    assert.equal(await app.page.locator(".rain-study-controls").count(), 0);
    const image = await app.page.locator(".rain-painted-city").evaluate(async el => {
      const source = getComputedStyle(el).backgroundImage.match(/url\(["']?(.*?)["']?\)/)[1];
      const img = new Image();
      img.src = source;
      await img.decode();
      return { source, width: img.naturalWidth, height: img.naturalHeight };
    });
    assert.match(image.source, /assets\/rain-watercolor\.png\?v=20261106$/);
    assert.ok(image.width > image.height && image.width >= 1600);
    assert.equal(await app.page.locator(".rain-slide").first().evaluate(el => getComputedStyle(el).animationName), "none");
  });

  it("pauses the rain motion when unselected or hidden and resumes without rebuilding drops", async () => {
    app = await openApp({ reducedMotion: "no-preference", seedDb: { sessions: { santi: {
      earned: { endedAt: T0, elapsedSeconds: 120 * 3600 },
    } } } });
    await goTo(app, "dashboard");
    await app.page.locator('.wp-option[data-id="rain"]').click();
    const slide = app.page.locator(".rain-slide").first();
    const playState = () => slide.evaluate(el => getComputedStyle(el).animationPlayState);
    await app.page.waitForFunction(() => !document.querySelector('.rain-study').classList.contains('rain-paused'));
    assert.equal(await playState(), "running");
    // Drive the same lifecycle event as a background tab without platform focus changes.
    await app.page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await playState(), "paused");
    await app.page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await playState(), "running");
    const count = await app.page.locator(".rain-still-drops use").count();
    await app.page.locator('.wp-option[data-id="swirl"]').click();
    await app.page.waitForFunction(() => document.querySelector('.rain-study').classList.contains('rain-paused'));
    assert.equal(await playState(), "paused");
    await app.page.locator('.wp-option[data-id="rain"]').click();
    assert.equal(await app.page.locator(".rain-still-drops use").count(), count);
  });

  it("retains the phone rain scene without initializing laptop glass", async () => {
    app = await openApp({ device: "phone" });
    await app.page.goto(app.page.url().split("?")[0] + "?me=santi&device=phone&bg=rain");
    await app.run(250);
    assert.equal(await app.page.locator(".rain-phone").isVisible(), true);
    assert.equal(await app.page.locator(".rain-study").isVisible(), false);
    assert.equal(await app.page.locator(".rain-still-drops use").count(), 0);
  });

  const hours = (h) => ({
    sessions: { santi: { a: { endedAt: T0 - 3600_000, elapsedSeconds: h * 3600, categoryKey: "thesis" } } },
  });
  const bg = (app) => app.page.locator("#backgroundLayer").getAttribute("data-bg");
  const option = (app, id) => app.page.locator('.wp-option[data-id="' + id + '"]');

  it("starts on the swirl with everything else locked", async () => {
    app = await openApp({ seedDb: hours(62) });
    await app.run(250);
    assert.equal(await bg(app), "swirl");
    await goTo(app, "dashboard");
    assert.equal(await option(app, "rain").isDisabled(), true);
    assert.equal((await option(app, "rain").textContent()).trim(), "Rainy window62 / 100 h");
    assert.equal(await app.has("statsChip", "has-new"), false);
  });

  it("chooses an unlocked one and keeps it across a reload", async () => {
    app = await openApp({ seedDb: hours(120) });
    await app.run(250);
    await goTo(app, "dashboard");
    await option(app, "rain").click();
    assert.equal(await bg(app), "rain");
    assert.equal(await app.page.evaluate(() => localStorage.getItem("wallpaper:santi")), '"rain"');

    await app.page.reload();
    await app.run(50);
    assert.equal(await bg(app), "rain", "the stored choice paints before the log loads");
  });

  it("selects Autumn Dusk beneath Rainy Window at 150 hours", async () => {
    app = await openApp({ seedDb: hours(150) });
    await app.run(250);
    await goTo(app, "dashboard");
    const variants = app.page.getByRole("group", { name: "Rainy window variants" });
    assert.equal(await variants.getByRole("button").count(), 2);
    assert.equal(await option(app, "rain-summer").isDisabled(), true);
    await option(app, "rain-autumn").click();
    assert.equal(await bg(app), "rain-autumn");
    assert.equal(await app.page.locator(".autumn-leaves").isVisible(), true);
    assert.equal(await app.page.locator(".rain-moving-drops").isVisible(), false);
    await app.page.reload();
    await app.run(50);
    assert.equal(await bg(app), "rain-autumn");
    await app.page.locator("#dashboardView").waitFor({ state: "visible" });
    await option(app, "rain").click();
    assert.equal(await bg(app), "rain");
  });

  it("unlocks Summer at 175 hours and plays the breeze only in view", async () => {
    app = await openApp({ seedDb: hours(175), reducedMotion: "no-preference" });
    await app.run(250);
    await goTo(app, "dashboard");
    const summer = option(app, "rain-summer");
    assert.equal((await summer.textContent()).trim(), "Summer");
    await summer.click();
    assert.equal(await bg(app), "rain-summer");
    assert.equal(await app.page.locator(".wp-rain").first().isVisible(), false);
    const painting = app.page.locator(".summer-village");
    assert.equal(await painting.evaluate(el => getComputedStyle(el).filter), "blur(1.5px)");
    await painting.evaluate(async el => {
      const source = getComputedStyle(el).backgroundImage.match(/url\("([^"]+)"\)/)[1];
      const image = new Image();
      image.src = source;
      await image.decode();
    });
    const flowers = app.page.locator(".summer-flower");
    assert.equal(await flowers.count(), 6);
    const flower = flowers.first();
    const playState = () => flower.evaluate(el => getComputedStyle(el).animationPlayState);
    assert.equal(await playState(), "running");
    await app.page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await playState(), "paused");
    await app.page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await playState(), "running");
    await app.page.reload();
    await app.run(50);
    assert.equal(await bg(app), "rain-summer");
    await app.page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await flower.evaluate(el => getComputedStyle(el).animationName), "none");
    await option(app, "rain-autumn").click();
    assert.equal(await painting.isVisible(), false);
  });

  it("previews the Summer painting on the phone", async () => {
    app = await openApp({ device: "phone" });
    await app.page.goto(app.page.url().split("?")[0] + "?me=santi&device=phone&bg=rain-summer");
    await app.run(250);
    assert.equal(await bg(app), "rain-summer");
    assert.equal(await app.page.locator(".summer-village").isVisible(), true);
    assert.equal(await app.page.evaluate(() => localStorage.getItem("wallpaper:santi")), null);
  });

  it("marks a new unlock until the dashboard is opened", async () => {
    app = await openApp({ seedDb: hours(120) });
    await app.run(250);
    assert.equal(await app.has("statsChip", "has-new"), true);
    await goTo(app, "dashboard");
    assert.equal(await app.has("statsChip", "has-new"), false);
    await app.page.reload();
    await app.run(250);
    assert.equal(await app.has("statsChip", "has-new"), false);
  });

  it("draws the 200-hour railway landscape behind the timer", async () => {
    app = await openApp();
    await app.page.goto(app.page.url().split("?")[0] + "?bg=hills&sky=13");
    await app.run(250);
    await app.page.waitForFunction(() => {
      const canvas = document.querySelector("canvas.wp-hills");
      return canvas.width >= innerWidth && canvas.getContext("2d").getImageData(0,0,1,1).data[3] === 255;
    });
    assert.equal(await bg(app), "hills");
    assert.equal(await app.page.locator('.wp-option[data-id="hills"] .wp-name').textContent(), "The Last Train Home");
  });

  it("draws the koi pond with four fish and lights it for the pinned hour", async () => {
    app = await openApp();
    await app.page.goto(app.page.url().split("?")[0] + "?bg=koi&sky=13");
    await app.run(250);
    assert.equal(await bg(app), "koi");
    assert.equal(await app.page.locator(".koi-school .koi-swim").count(), 4);
    assert.equal(await app.page.locator(".koi-shadows .koi-swim").count(), 4);
    assert.equal(await app.page.locator(".koi-school .koi-sway").first().isVisible(), true);
    const v = (name) => app.page.locator(".wp-koi").evaluate((el, n) => el.style.getPropertyValue(n), name);
    assert.equal(await v("--pond-light"), "#ffffff");
    assert.equal(await v("--sun-on"), "1");

    await app.page.goto(app.page.url().split("?")[0] + "?bg=koi&sky=23");
    await app.run(250);
    assert.equal(await v("--moon-on"), "1");
    assert.notEqual(await v("--pond-light"), "#ffffff");
    assert.deepEqual(app.errors, []);
  });

  it("previews with ?bg= without unlocking or saving", async () => {
    app = await openApp({ seedDb: hours(1) });
    await app.page.goto(app.page.url().split("?")[0] + "?bg=rain");
    await app.run(250);
    assert.equal(await bg(app), "rain");
    assert.equal(await app.page.evaluate(() => localStorage.getItem("wallpaper:santi")), null);
  });

  it("keeps Swirl's moving pixels bounded on Retina-sized windows and after resize", async () => {
    app = await openApp();
    await app.page.setViewportSize({ width: 2880, height: 1800 });
    await app.run(100);
    await app.page.waitForFunction(() => document.querySelector(".swirl-canvas")?.height === 600);
    const canvas = app.page.locator(".swirl-canvas");
    assert.deepEqual(await canvas.evaluate(el => [el.width, el.height]), [960, 600]);
    assert.equal(await app.page.locator(".wp-swirl > .orbit > .blob").first().isVisible(), false);
    assert.equal(await canvas.isVisible(), true);
    await app.page.setViewportSize({ width: 600, height: 900 });
    await app.run(100);
    await app.page.waitForFunction(() => document.querySelector(".swirl-canvas")?.height === 900);
    assert.deepEqual(await canvas.evaluate(el => [el.width, el.height]), [600, 900]);
    assert.equal(await canvas.evaluate(el => el.getContext("2d").getImageData(300, 450, 1, 1).data[3]), 255);
  });

  it("Swirl moves, stops drawing when unselected or hidden, and respects reduced motion", async () => {
    app = await openApp({ reducedMotion: "no-preference", seedDb: hours(350) });
    // Count writes to the visible drawing surface, not a production function.
    await app.page.evaluate(() => {
      window.__swirlDraws = 0;
      const original = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function(...args) {
        if (this.canvas.classList.contains("swirl-canvas")) window.__swirlDraws++;
        return original.apply(this, args);
      };
    });
    const image = () => app.page.locator(".swirl-canvas").evaluate(el => el.toDataURL());
    const draws = () => app.page.evaluate(() => window.__swirlDraws);
    const before = await image();
    await app.run(1000);
    assert.notEqual(await image(), before, "the color scene actually moves");
    assert.ok(await draws() > 0);
    await goTo(app, "dashboard");
    await option(app, "rain").click();
    const onRain = await draws();
    await app.run(1000);
    assert.equal(await draws(), onRain, "unselected Swirl does no drawing");
    await option(app, "swirl").click();
    await app.run(100);
    assert.ok(await draws() > onRain, "switching back restarts it");

    await app.page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const hidden = await draws();
    await app.run(1000);
    assert.equal(await draws(), hidden);
    await app.page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await app.run(100);
    assert.ok(await draws() > hidden);

    // Media changes are browser events, independent of the paused app clock.
    // Wait for delivery before advancing animation time or reading pixels.
    const motion = async (reducedMotion) => {
      await app.page.evaluate(() => {
        window.__motionChanged = new Promise(resolve =>
          matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", resolve, { once: true }));
      });
      await app.page.emulateMedia({ reducedMotion });
      await app.page.evaluate(() => window.__motionChanged);
      await app.run(100);
    };
    await motion("reduce");
    const still = await image(), stopped = await draws();
    await app.run(1000);
    assert.equal(await image(), still);
    assert.equal(await draws(), stopped);
    await motion("no-preference");
    assert.ok(await draws() > stopped, "changing the OS preference restores motion");
  });

  it("keeps the CSS Swirl when a canvas context is unavailable", async () => {
    app = await openApp();
    await app.page.context().addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    await app.page.reload();
    await app.run(100);
    assert.equal(await app.page.locator(".swirl-canvas").count(), 0);
    assert.equal(await app.page.locator(".wp-swirl > .orbit > .blob").first().isVisible(), true);
    await app.click("startBtn");
    await app.run(1000);
    assert.equal((await app.db("room/santi")).running, true);
  });
});
