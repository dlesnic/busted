// End-to-end tests for the Busted extension in a real Chromium.
// Loads the unpacked extension, serves fake sites on 127.0.0.1:8123 and drives the
// popup, the blocked page, the wheel, focus sessions and daily limits. Takes about 4 minutes.
// setup (once): npm install && npx playwright-core install chromium
// usage: npm test, or node tests/e2e.mjs <extension dir> [only-substring]   e.g. node tests/e2e.mjs extension bug1
// The daily-limit tests need the test browser to be left alone: they count time in the front tab.
import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EXT = path.resolve(process.argv[2]);
const ONLY = process.argv[3] || "";
const PORT = 8123;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<title>OK ${req.headers.host}</title><h1>real page</h1>`);
}).listen(PORT, "127.0.0.1");

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "busted-e2e-"));
const ctx = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    // every hostname, with or without a port, lands on the local test server
    `--host-resolver-rules=MAP * 127.0.0.1:${PORT}`,
    "--autoplay-policy=document-user-activation-required",
  ],
});

let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const ID = new URL(sw.url()).host;
const ext = (p) => `chrome-extension://${ID}/${p}`;

const errors = [];
ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`)));

// Control page: an extension page that stays open, used to call chrome.* APIs.
const ctl = await ctx.newPage();
await ctl.goto(ext("popup/popup.html"));
const api = (fn, arg) => ctl.evaluate(fn, arg);
// Every rule for a site has a twin for the same host written with a final dot ("youtube.com."), tested on its own below.
// The checks in this file read the list without the twins.
const allRules = () => api(() => chrome.declarativeNetRequest.getDynamicRules().then((r) => r.map((x) => x.condition.urlFilter).sort()));
const rules = async () => (await allRules()).filter((f) => !/^\|\|[^/^]*\.[/^]/.test(f));
const store = (keys) => api((k) => chrome.storage.local.get(k), keys);
const setStore = (obj) => api((o) => chrome.storage.local.set(o), obj);
const site = (domain, extra = {}) => ({ id: domain, domain, enabled: true, schedule: null, ...extra });
const todayKey = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

async function waitFor(fn, what, timeout = 8000, step = 100) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    await sleep(step);
  }
  throw new Error(`timeout waiting for: ${what} (last: ${JSON.stringify(last)})`);
}
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, what) => { if (!c) throw new Error(`failed: ${what}`); };

/** Run code inside the extension's service worker, waking it first if it is asleep. */
async function swEval(fn, arg) {
  for (let i = 0; i < 40; i++) {
    const w = ctx.serviceWorkers()[0];
    if (w) { try { return await w.evaluate(fn, arg); } catch {} }
    await api(() => chrome.storage.session.set({ wake: Date.now() }));
    await sleep(100);
  }
  throw new Error("service worker not reachable");
}
/**
 * What Chrome's idle check answers inside the extension: "active", "idle" or "locked".
 * The real answer depends on whether someone is touching this computer, so tests always set it.
 */
const setIdleState = (state) => swEval((s) => { chrome.idle.queryState = async () => s; }, state);

async function reset() {
  for (const p of ctx.pages()) if (p !== ctl) await p.close();
  await setIdleState("active");
  // Closing the pages makes the extension count one last step. Let that finish, so it cannot write into the next test.
  await sleep(250);
  await api(() => chrome.storage.session.remove("track"));
  await api(() => chrome.storage.local.clear());
  await waitFor(async () => (await rules()).length === 0, "rules cleared after reset");
  await ctl.reload();
  // The control page is the popup, and on opening it saves when it was first opened ("rate"). Wait for that,
  // or it can land after the next test has stored its own value and replace it.
  await waitFor(async () => (await store("rate")).rate, "the control popup has finished opening");
}

/** Navigate to a URL that may be blocked; resolves once the tab settles. */
async function visit(page, url) {
  try { await page.goto(url, { waitUntil: "domcontentloaded" }); } catch {}
}
const isBlockedPage = (page, domain) => page.url().startsWith(ext("blocked/blocked.html")) && page.url().includes(`site=${encodeURIComponent(domain)}`);

const results = [];
async function test(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  await reset();
  const t0 = Date.now();
  try { await fn(); results.push([name, "PASS", Date.now() - t0]); console.log(`PASS  ${name}  (${Date.now() - t0} ms)`); }
  catch (e) { results.push([name, "FAIL", e.message]); console.log(`FAIL  ${name}\n      ${e.message}`); }
}

// ---------------------------------------------------------------- startup
const firstRun = await waitFor(async () => (await store("insights")).insights, "Insights set at install").catch(() => null);
await test("install: Insights is on from the start", async () => {
  ok(firstRun?.on === true && firstRun.since > Date.now() - 60000, `on with a start date: ${JSON.stringify(firstRun)}`);
});

const tickAlarm = () => api(() => chrome.alarms.get("focus-tick").then((a) => a || null));
const scheduleAlarm = () => api(() => chrome.alarms.get("schedule-change").then((a) => a || null));
const hhmm = (d) => [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");

await test("tick: off while nothing needs it, even with a site always blocked", async () => {
  await waitFor(async () => !(await tickAlarm()), "no tick alarm with an empty list");
  await setStore({ sites: [site("always.test")] });
  await waitFor(async () => (await rules()).length === 1, "always-on rule");
  await sleep(500);
  eq(await tickAlarm(), null, "no tick alarm for an always-blocked site");
});

await test("tick: a schedule wakes the worker when it starts, not every minute; pausing it clears the alarm", async () => {
  const start = new Date(Math.ceil((Date.now() + 2 * 3600000) / 60000) * 60000), end = new Date(start.getTime() + 3600000);
  await setStore({ sites: [site("s.test", { schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: hhmm(start), end: hhmm(end) } })] });
  const a = await waitFor(scheduleAlarm, "schedule alarm on");
  ok(Math.abs(a.scheduledTime - start.getTime() - 300) < 50, `set for the start (${Math.round(a.scheduledTime - start.getTime())} ms off)`);
  eq(await tickAlarm(), null, "no minute tick for a schedule");
  await setStore({ sites: [site("s.test", { schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: hhmm(start), end: hhmm(end) }, enabled: false })] });
  await waitFor(async () => !(await scheduleAlarm()), "schedule alarm off");
});

await test("tick: a schedule that starts soon blocks the site on time, with no minute tick", async () => {
  // Chrome won't fire an alarm sooner than 30 s away: start on the first whole minute at least 40 s from now.
  const start = new Date(Math.ceil((Date.now() + 40000) / 60000) * 60000), end = new Date(start.getTime() + 3600000);
  await setStore({ sites: [site("soon.test", { schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: hhmm(start), end: hhmm(end) } })] });
  await waitFor(scheduleAlarm, "schedule alarm on");
  eq((await rules()).length, 0, "not blocked before it starts");
  await waitFor(async () => (await rules()).length === 1, "blocked once it starts", start.getTime() - Date.now() + 15000, 250);
  ok(Date.now() - start.getTime() < 5000, `blocked ${Math.round((Date.now() - start.getTime()) / 1000)} s after the start`);
  eq(await tickAlarm(), null, "still no minute tick");
});

await test("tick: a daily limit turns it on, removing the site turns it off", async () => {
  await setStore({ sites: [site("l.test", { limit: 30 })] });
  await waitFor(tickAlarm, "tick alarm on");
  await setStore({ sites: [] });
  await waitFor(async () => !(await tickAlarm()), "tick alarm off");
});

await test("tick: with Insights on it runs only while a web page is being counted", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  await sleep(600);
  eq(await tickAlarm(), null, "off with no web page in front");
  const p = await ctx.newPage();
  await visit(p, `http://fine.test:${PORT}/`);
  await p.bringToFront();
  await waitFor(tickAlarm, "on with a web page in front");
  await ctl.bringToFront();
  await waitFor(async () => !(await tickAlarm()), "off when the page is no longer in front");
  await p.bringToFront();
  await waitFor(tickAlarm, "on again");
  await setStore({ insights: { on: false, since: Date.now() } });
  await waitFor(async () => !(await tickAlarm()), "off when Insights is turned off");
});

const track = async () => (await api(() => chrome.storage.session.get("track"))).track || null;
/** Seed the step being counted, end it by switching tabs, and return what was saved. */
async function endStep(secsAgo, every) {
  await setStore({ insights: { on: true, since: Date.now() - 86400000 } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await visit(a, `http://next.test:${PORT}/`);
  await visit(b, `http://other.test:${PORT}/`);
  await waitFor(async () => (await track())?.site === "other.test", "a page is counted");
  await api((t) => chrome.storage.session.set({ track: t }), { keys: [], since: Date.now() - secsAgo * 1000, site: "long.test", audible: false, away: false, ...(every ? { every } : {}) });
  await a.bringToFront();
  return waitFor(async () => { const k = "act:" + todayKey(); return (await store(k))[k]?.s?.["long.test"]; }, "the step is saved");
}
await test("tick: every 5 minutes while only Insights needs it, every minute as soon as a daily limit does", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const p = await ctx.newPage();
  await visit(p, `http://fine.test:${PORT}/`);
  const a = await waitFor(tickAlarm, "tick alarm on");
  eq(a.periodInMinutes, 5, "period");
  const off = a.scheduledTime % 300000;
  ok(off < 50 || off > 299950, `on a whole 5 minutes (${Math.round(off)} ms off)`);
  eq((await track()).every, 5, "the step knows its period");
  await setStore({ sites: [site("s.test", { limit: 30 })] });
  await waitFor(async () => (await tickAlarm())?.periodInMinutes === 1 && (await track()).every === 1, "every minute with a limit");
  await setStore({ sites: [site("s.test", { limit: 30, enabled: false })] });
  await waitFor(async () => (await tickAlarm())?.periodInMinutes === 5 && (await track()).every === 5, "every 5 minutes again");
});

await test("tick: a 5-minute step is counted in full", async () => {
  const s = await endStep(280, 5);
  ok(s > 279 && s < 284, `about 280 s (got ${s})`);
});

await test("tick: after a long gap (sleep), and with the one-minute check, at most 70 s count", async () => {
  eq(await endStep(7200, 5), 70, "2 hours asleep");
  await reset();
  eq(await endStep(280, 1), 70, "one-minute check");
});

await test("tick: a step that ends just after midnight is saved under the day it started", async () => {
  await setStore({ insights: { on: true, since: Date.now() - 86400000 } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await visit(a, `http://next.test:${PORT}/`);
  await visit(b, `http://other.test:${PORT}/`);
  await waitFor(async () => (await track())?.site === "other.test", "a page is counted");
  // Move the worker's clock to 2 seconds after the coming midnight.
  const today = todayKey();
  const now = await swEval(() => {
    const Real = (self.RealDate ||= Date), n = new Real(), shift = new Real(n.getFullYear(), n.getMonth(), n.getDate() + 1, 0, 0, 2) - n;
    self.Date = class extends Real { constructor(...x) { if (x.length) super(...x); else super(Real.now() + shift); } static now() { return Real.now() + shift; } };
    return Date.now();
  });
  try {
    await api((t) => chrome.storage.session.set({ track: t }), { keys: [], since: now - 200000, site: "long.test", audible: false, away: false, every: 5 });
    await a.bringToFront();
    const t = new Date(now), z = (x) => String(x).padStart(2, "0"), tomorrow = `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}`;
    const got = await waitFor(async () => { const g = await store([`act:${today}`, `act:${tomorrow}`]); return g[`act:${tomorrow}`]?.v?.["next.test"] ? g : null; }, "both days saved");
    const before = got[`act:${today}`], after = got[`act:${tomorrow}`];
    ok(before?.s?.["long.test"] > 199 && before.s["long.test"] < 204, `time is on the old day: ${JSON.stringify(before)}`);
    ok(before.h["23"] && before.t["long.test"][0][0] >= 1435, "in its last hour");
    eq(after.s?.["long.test"], undefined, "none of it on the new day");
  } finally {
    await swEval(() => { if (self.RealDate) self.Date = self.RealDate; });
  }
});

await test("popup: opening and closing it doesn't stop Insights from counting the page behind it", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const p = await ctx.newPage();
  await visit(p, `http://fine.test:${PORT}/`);
  await waitFor(async () => (await track())?.site === "fine.test", "counted");
  const opens = async () => { const k = "act:" + todayKey(); return (await store(k))[k]?.v?.["fine.test"]; };
  const n = await opens();
  // As in a visible Chrome: with the popup open, the window reports that it has no focus and sends one focus event.
  await swEval(() => {
    self.realGet ||= chrome.windows.get; self.away = false;
    chrome.windows.get = async (...x) => ({ ...(await self.realGet.call(chrome.windows, ...x)), focused: !self.away && !(await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length });
  });
  try {
    const popups = () => swEval(() => chrome.runtime.getContexts({ contextTypes: ["POPUP"] }).then((c) => c.length));
    await swEval(() => chrome.action.openPopup());
    await waitFor(async () => (await popups()) === 1, "popup open");
    await setStore({ sites: [site("other.test")] });   // adding a site from the popup
    await sleep(1200);
    eq((await track())?.site, "fine.test", "still counted while the popup is open");
    ok(await tickAlarm(), "tick still on");
    eq(await opens(), n, "not counted as another open");
    // Close it, and leave for another app at the same moment.
    await swEval(() => { self.away = true; });
    await api(() => chrome.extension.getViews({ type: "popup" }).forEach((w) => w.close()));
    await waitFor(async () => (await popups()) === 0, "popup closed");
    await waitFor(async () => !(await track())?.site && !(await tickAlarm()), "closing it checks again, and stops when Chrome isn't in front");
  } finally {
    await swEval(() => { if (self.realGet) chrome.windows.get = self.realGet; });
  }
});

await test("incognito: Insights never saves it, but a daily limit still counts there", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await visit(a, `http://normal.test:${PORT}/`);
  await a.bringToFront();
  await waitFor(async () => (await track())?.site === "normal.test", "a normal page is counted");
  await visit(b, `http://lim.test:${PORT}/`);
  await a.bringToFront();
  await waitFor(async () => (await track())?.site === "normal.test", "back on the normal page");
  await api((k) => chrome.storage.local.remove(k), "act:" + todayKey());
  // The browser tests can't open a real incognito window, so report every tab as incognito.
  await swEval(() => { self.realQuery ||= chrome.tabs.query; chrome.tabs.query = async (q) => (await self.realQuery.call(chrome.tabs, q)).map((t) => ({ ...t, incognito: true })); });
  try {
    await setStore({ sites: [site("lim.test", { limit: 30 })] });
    await b.bringToFront(); await sleep(2000);
    const t = await track();
    eq([t.site, t.keys], ["", ["lim.test"]], "no site for Insights, but the limit is counted");
    await a.bringToFront(); await sleep(500);
    const day = (await store("act:" + todayKey()))["act:" + todayKey()] || {};
    ok(!day.s?.["lim.test"] && !day.v?.["lim.test"] && !day.v?.["normal.test"], `nothing from incognito is saved: ${JSON.stringify(day)}`);
    ok((await store("usage")).usage.secs["lim.test"] > 1.5, "limit time");
  } finally {
    await swEval(() => { if (self.realQuery) chrome.tabs.query = self.realQuery; });
  }
});

await test("tick: with Insights on it stops when nobody is at the computer", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await visit(a, `http://fine.test:${PORT}/`);
  await visit(b, `http://other.test:${PORT}/`);
  await waitFor(tickAlarm, "on while someone is there");
  await setIdleState("idle");
  await a.bringToFront();
  await waitFor(async () => !(await tickAlarm()), "off while away");
});

await test("tick: a focus session turns it on until the session ends", async () => {
  await setStore({ focus: { until: Date.now() + 3000, mode: "all" } });
  await waitFor(tickAlarm, "tick alarm on");
  // Chrome may hold back an alarm that is less than 30 s away.
  await waitFor(async () => !(await tickAlarm()), "tick alarm off after the session", 70000, 500);
});

await test("bug3: tick alarm is aligned to whole minutes", async () => {
  await setStore({ sites: [site("s.test", { limit: 30 })] });
  const a = await waitFor(tickAlarm, "tick alarm on");
  const off = a.scheduledTime % 60000;
  ok(off < 50 || off > 59950, `alarm fires ${Math.round(off)} ms past the minute`);
});

// ---------------------------------------------------------------- popup
await test("popup: add a site by typing, normalised, rule created", async () => {
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await p.fill("#domain", "https://www.YouTube.com/watch?v=1");
  await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await p.locator(".item .domain").allTextContents()).join() === "youtube.com", "list shows youtube.com");
  eq(await p.inputValue("#domain"), "", "input cleared");
  eq(await p.textContent("#summary"), "1 of 1 site blocked right now", "summary");
  eq(await p.locator(".item .pill").textContent(), "Blocked", "pill");
  await waitFor(async () => (await rules()).join() === "||youtube.com^", "rule for youtube.com");
});

await test("popup: duplicate and invalid input show errors, nothing added", async () => {
  await setStore({ sites: [site("youtube.com")] });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await p.fill("#domain", "youtube.com"); await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await p.textContent("#error")).includes("already"), "duplicate error");
  await p.fill("#domain", "not a domain"); await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await p.textContent("#error")).includes("doesn't look like a domain"), "invalid error");
  eq((await store("sites")).sites.length, 1, "site count");
});

await test("popup: preset chip adds and removes all its domains", async () => {
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await p.locator(".chip", { hasText: /^X$/ }).click();
  await waitFor(async () => ((await store("sites")).sites || []).map((s) => s.domain).sort().join() === "twitter.com,x.com", "x.com + twitter.com added");
  await waitFor(async () => (await rules()).join() === "||twitter.com^,||x.com^", "two rules");
  ok(await p.locator(".chip.sel", { hasText: /^X$/ }).count() === 1, "chip marked selected");
  await p.locator(".chip", { hasText: /^X$/ }).click();
  await waitFor(async () => ((await store("sites")).sites || []).length === 0, "removed");
  await waitFor(async () => (await rules()).length === 0, "rules gone");
});

await test("popup: More shows every preset group", async () => {
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  eq(await p.locator(".chip").count(), 9, "chips in Popular");
  await p.click("#more");
  eq(await p.locator(".group-name").allTextContents(), ["Popular", "Social & chat", "Video & streaming", "News", "Shopping", "Games"], "groups");
  eq(await p.locator(".chip").count(), 47, "all chips");
  await p.click("#more");
  eq(await p.locator(".chip").count(), 9, "collapsed again");
});

await test("popup: pause switch lifts the block, re-enable restores it", async () => {
  await setStore({ sites: [site("youtube.com")] });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await p.locator(".item .switch").click();
  await waitFor(async () => (await p.locator(".item .pill").textContent()) === "Paused", "pill Paused");
  eq(await p.textContent("#summary"), "0 of 1 site blocked right now", "summary");
  await waitFor(async () => (await rules()).length === 0, "rule removed");
  await p.locator(".item .switch").click();
  await waitFor(async () => (await rules()).join() === "||youtube.com^", "rule back");
});

await test("popup: schedule editor saves mode, days and times", async () => {
  await setStore({ sites: [site("youtube.com")] });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await p.locator(".item .toggle-edit").click();
  await p.locator(".item .seg button[data-mode=schedule]").click();
  await waitFor(async () => { const c = (await store("sites")).sites[0].schedule; return c && c.days.join() === "1,2,3,4,5" && c.start === "09:00" && c.end === "18:00"; }, "default schedule");
  eq(await p.locator(".item .sched").textContent(), "Weekdays, 09:00-18:00", "label");
  await p.locator(".item .presets button[data-preset=all]").click();
  await waitFor(async () => (await store("sites")).sites[0].schedule.days.length === 7, "every day");
  // Hours that don't include now: the status must follow while the keyboard is still in the field, at any time of day.
  const later = (n) => `${String((new Date().getHours() + n) % 24).padStart(2, "0")}:00`;
  await p.locator(".item .start").focus();
  await p.locator(".item .start").fill(later(2)); await p.locator(".item .start").dispatchEvent("change");
  await p.locator(".item .end").fill(later(3)); await p.locator(".item .end").dispatchEvent("change");
  await waitFor(async () => (await store("sites")).sites[0].schedule.end === later(3), "later hours saved");
  eq(await p.locator(".item .pill").textContent(), "Off-hours", "pill follows the new hours");
  // same start and end = all day -> blocked right now
  await p.locator(".item .start").focus();
  await p.locator(".item .start").fill("10:00"); await p.locator(".item .start").dispatchEvent("change");
  await waitFor(async () => (await store("sites")).sites[0].schedule.start === "10:00", "start saved");
  // Typing a time changes it digit by digit. The field must survive each save, or the rest of the digits are lost.
  ok(await p.evaluate(() => document.activeElement?.classList.contains("start")), "the time field keeps the keyboard focus after a save");
  await p.locator(".item .end").fill("10:00"); await p.locator(".item .end").dispatchEvent("change");
  await waitFor(async () => (await store("sites")).sites[0].schedule.end === "10:00", "end saved");
  eq(await p.locator(".item .sched").textContent(), "Every day, all day", "label all day");
  eq(await p.locator(".item .pill").textContent(), "Blocked", "pill");
  await waitFor(async () => (await rules()).length === 1, "rule on");
  // a single day toggle
  const today = new Date().getDay();
  const label = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][today];
  await p.locator(".item .days button", { hasText: label }).click();
  await waitFor(async () => !(await store("sites")).sites[0].schedule.days.includes(today), "today removed");
  await waitFor(async () => (await p.locator(".item .pill").textContent()) === "Off-hours", "pill Off-hours");
  await waitFor(async () => (await rules()).length === 0, "rule off");
  // back to Always
  await p.locator(".item .seg button[data-mode=always]").click();
  await waitFor(async () => (await store("sites")).sites[0].schedule === null, "always");
  await waitFor(async () => (await rules()).length === 1, "rule on again");
});

// ---- groups: one rule for several sites ----
const hourFrom = (n) => `${String((new Date().getHours() + n) % 24).padStart(2, "0")}:00`;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const openPopup = async () => { const p = await ctx.newPage(); await p.goto(ext("popup/popup.html")); return p; };
const group = (id, extra = {}) => ({ id, name: id, enabled: true, schedule: { days: EVERY_DAY, start: hourFrom(2), end: hourFrom(3) }, ...extra });
const setTime = async (p, sel, value) => { await p.locator(sel).fill(value); await p.locator(sel).dispatchEvent("change"); };
const addInGroup = async (p, domain) => { await p.fill("#group-view .gv-domain", domain); await p.click("#group-view .gv-form button[type=submit]"); };

await test("groups: Add group opens a screen of its own, Cancel saves nothing, and Create makes the group with its sites", async () => {
  const p = await openPopup();
  eq(await p.locator("#group-list .group").count(), 0, "no groups yet");
  await p.click("#add-group");
  ok(await p.locator("#group-view .gv").isVisible(), "the group screen is open");
  for (const sel of ["#add-form", "#chips", "#list", "header"]) ok(await p.locator(sel).isHidden(), `${sel} is hidden while a group is being made`);
  ok(await p.evaluate(() => document.activeElement?.classList.contains("gname-input")), "its name is ready to be typed");
  await p.keyboard.type("Work hours");
  await addInGroup(p, "reddit.com");
  eq(await p.locator("#group-view .member .domain").allTextContents(), ["reddit.com"], "the site shows in the group");
  await p.click("#group-view .gv-cancel");
  ok(await p.locator("#add-form").isVisible() && await p.locator("#group-view").isHidden(), "back on the main screen");
  const none = await store(["groups", "sites"]);
  ok(!none.groups?.length && !none.sites?.length, "Cancel saved nothing");

  await p.click("#add-group");
  eq(await p.inputValue("#group-view .gname-input"), "", "a new group starts empty again");
  await p.keyboard.type("Work hours");
  for (const day of ["Sa", "Su"]) await p.locator("#group-view .days button", { hasText: day }).click();
  await setTime(p, "#group-view .start", hourFrom(2));
  await setTime(p, "#group-view .end", hourFrom(3));
  await addInGroup(p, "reddit.com");
  await addInGroup(p, "x.com");
  await addInGroup(p, "reddit.com");
  eq(await p.locator("#group-view .gv-error").textContent(), "reddit.com is already on the list.", "the same site twice");
  eq((await store("groups")).groups ?? [], [], "nothing is saved before Create group");
  await p.click("#group-view .gv-save");

  await waitFor(async () => (await store("groups")).groups?.length === 1, "group saved");
  const { groups } = await store("groups"), { sites } = await store("sites");
  eq([groups[0].name, groups[0].schedule.days.length, groups[0].schedule.start, groups[0].schedule.end], ["Work hours", 7, hourFrom(2), hourFrom(3)], "the group as typed");
  eq(sites.map((x) => [x.domain, x.group === groups[0].id]), [["x.com", true], ["reddit.com", true]], "both sites are in it");
  ok(await p.locator("#group-view").isHidden(), "the group screen closed");
  eq(await p.locator("#group-list .gname").textContent(), "Work hours", "the group is on the main screen");
  eq(await p.locator("#group-list .sched").textContent(), `Every day, ${hourFrom(2)}-${hourFrom(3)} · 2 sites`, "its hours and count");
  eq(await p.locator("#group-list .pill").textContent(), "Off-hours", "its status");
  eq(await p.locator("#list .item").count(), 0, "sites in a group are not repeated in the list below");
  eq((await rules()).length, 0, "outside the group's hours nothing is blocked");

  // One change of hours, made inside the group, applies to both sites.
  await p.click("#group-list .gopen");
  eq(await p.inputValue("#group-view .gname-input"), "Work hours", "the group's own screen, with its name as the title");
  await setTime(p, "#group-view .start", "10:00");
  await setTime(p, "#group-view .end", "10:00");
  await waitFor(async () => (await rules()).length === 2, "all day: both sites are blocked");
  await p.click("#group-view .gv-save");
  await waitFor(async () => (await p.locator("#summary").textContent()) === "2 of 2 sites blocked right now", "the summary counts them");

  await p.locator("#group-list .switch").click();
  await waitFor(async () => (await rules()).length === 0, "pausing the group opens both");
  await p.locator("#group-list .switch").click();
  await waitFor(async () => (await rules()).length === 2, "and resuming blocks both");
  await p.close();
});

await test("groups: sites are added and taken out inside the group, and deleting a group removes its sites", async () => {
  await setStore({ groups: [group("Work")], sites: [site("reddit.com", { group: "Work" }), site("x.com", { group: "Work" }), site("youtube.com")] });
  const p = await openPopup();
  eq(await p.locator("#list .item .domain").allTextContents(), ["youtube.com"], "the list below holds only the site with its own rule");
  eq(await p.locator("#group-list .gsites").textContent(), "reddit.com, x.com", "the group names its sites");
  eq((await rules()).join(), "||youtube.com^", "only the always-blocked site is blocked outside the group's hours");

  await p.click("#group-list .gopen");
  await p.locator('#group-view .member[data-key="reddit.com"] .remove').click();
  await waitFor(async () => { const s = (await store("sites")).sites.find((x) => x.domain === "reddit.com"); return !s.group && s.schedule?.start === hourFrom(2) && s.schedule.end === hourFrom(3); }, "out of the group, with the group's hours as its own");
  eq(await p.locator("#group-view .member").count(), 1, "one site left in the group");

  // A site that is already on the list moves in when it is typed here, and a new one is added.
  await addInGroup(p, "youtube.com");
  await waitFor(async () => (await store("sites")).sites.find((x) => x.domain === "youtube.com").group === "Work", "youtube.com joined");
  await waitFor(async () => (await rules()).length === 0, "it now follows the group's hours");
  await addInGroup(p, "twitch.tv");
  await waitFor(async () => (await store("sites")).sites.some((x) => x.domain === "twitch.tv" && x.group === "Work"), "a new site goes straight into the group");
  // Quick add inside the group.
  await p.locator("#group-view .gv-chips .chip", { hasText: /^Netflix$/ }).click();
  await waitFor(async () => (await store("sites")).sites.some((x) => x.domain === "netflix.com" && x.group === "Work"), "a popular site, one click");

  await p.click("#group-view .delete-group");
  await waitFor(async () => (await store("groups")).groups.length === 0, "group deleted");
  const { sites } = await store("sites");
  eq(sites.map((s) => s.domain).join(), "reddit.com", "the group's sites went with it; the one taken out earlier stays");
  ok(await p.locator("#group-view").isHidden() && (await p.locator("#group-list .group").count()) === 0, "back on the main screen, no group left");
  await p.close();
});

await test("groups: while the list is locked a group can't be paused, changed or emptied, and new things can still be added", async () => {
  await setStore({ groups: [group("Work", { schedule: null })], sites: [site("reddit.com", { group: "Work" }), site("youtube.com")], lock: { mode: "code" } });
  const p = await openPopup();
  await waitFor(async () => (await rules()).length === 2, "blocked");
  await p.locator("#group-list .switch").click({ force: true });
  await p.click("#group-list .gopen");
  ok(await p.locator("#group-view .gv.fixed").count() === 1, "its name and hours are shown but can't be changed");
  await p.locator("#group-view .seg button[data-mode=schedule]").click({ force: true });
  await p.locator("#group-view .member .remove").click({ force: true });
  await p.locator("#group-view .delete-group").click({ force: true });
  await sleep(300);
  const now = await store(["groups", "sites"]);
  ok(now.groups.length === 1 && now.groups[0].enabled && now.groups[0].schedule === null && now.sites.find((x) => x.domain === "reddit.com").group === "Work", "nothing changed");

  // A site that is already blocked can't be moved, because that would change its rule. A new site can always be added.
  await addInGroup(p, "youtube.com");
  eq(await p.locator("#group-view .gv-error").textContent(), "Your list is locked. Unlock it to move youtube.com, which is already blocked.", "moving a blocked site");
  await addInGroup(p, "x.com");
  await waitFor(async () => (await store("sites")).sites.some((x) => x.domain === "x.com" && x.group === "Work"), "a new site is added to the locked group");
  await p.click("#group-view .gv-save");

  // A new group has no sites yet, so making one weakens nothing.
  await p.click("#add-group");
  await p.keyboard.type("Evenings");
  await addInGroup(p, "twitch.tv");
  await p.click("#group-view .gv-save");
  await waitFor(async () => (await store("groups")).groups.length === 2, "a group can be created while locked");
  ok((await store("sites")).sites.some((x) => x.domain === "twitch.tv" && !!x.group), "with its new site");
  await p.close();
});

await test("groups: the state every page reads has each site with its group's rule", async () => {
  await setStore({ groups: [group("Work", { schedule: { days: EVERY_DAY, start: "10:00", end: "10:00" } })], sites: [site("reddit.com", { group: "Work" })] });
  await waitFor(async () => (await rules()).length === 1, "blocked through its group");
  const st = await api(async () => {
    const { findBlock, loadState } = await import("/lib/shared.js");
    const state = await loadState();
    return { hit: findBlock("https://www.reddit.com/r/all", state), schedule: !!state.sites[0].schedule };
  });
  eq(st, { hit: "reddit.com", schedule: true }, "every page that reads the state sees the site with its group's hours");
});

await test("popup: the site in the tab behind the popup waits in the box as a tag, and Block adds it", async () => {
  // In these tests the popup is a tab itself, so the tab "behind" it is put in by hand.
  const onSite = async (url) => {
    const p = await ctx.newPage();
    await p.addInitScript((u) => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = (o) => (o?.active ? Promise.resolve([{ url: u }]) : q(o)); }, url);
    await p.goto(ext("popup/popup.html"));
    return p;
  };
  const tag = "#add-form #tab-tag";
  await setStore({ sites: [site("youtube.com")] });
  const p = await onSite("https://www.linkedin.com/feed/");
  await waitFor(() => p.locator(tag).isVisible(), "the tag shows");
  eq([(await p.locator(`${tag} .tag-name`).textContent()).trim(), await p.getAttribute("#domain", "placeholder")], ["linkedin.com", ""], "it names the site, in place of the example text");
  eq(await p.locator("#block-current").count(), 0, "no separate row in the list any more");
  // Typing something else puts the tag away; emptying the box brings it back.
  await p.fill("#domain", "red");
  ok(await p.locator(tag).isHidden(), "gone while typing");
  await p.fill("#domain", "");
  ok(await p.locator(tag).isVisible(), "back when the box is empty");
  await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await store("sites")).sites.some((x) => x.domain === "linkedin.com"), "Block adds the site in the tag");
  await waitFor(() => p.locator(tag).isHidden(), "no tag once the site is on the list");
  ok(await p.locator("#chips .chip.sel", { hasText: /^LinkedIn$/ }).count() === 1, "and its Quick add chip is marked");
  await p.close();

  // A site that is a Quick add chip is blocked the way its chip blocks it: X is x.com and twitter.com.
  await setStore({ sites: [] });
  const x = await onSite("https://x.com/home");
  await waitFor(() => x.locator(tag).isVisible(), "tag for x.com");
  await x.press("#domain", "Enter");
  await waitFor(async () => { const d = (await store("sites")).sites.map((s) => s.domain).sort().join(); return d === "twitter.com,x.com"; }, "both addresses of X");
  ok(await x.locator("#chips .chip.sel", { hasText: /^X$/ }).count() === 1, "the X chip is marked");
  await x.close();

  // The small ✕ puts the tag away for good, and the box is an ordinary box again.
  await setStore({ sites: [] });
  const r = await onSite("https://www.reddit.com/");
  await waitFor(() => r.locator(tag).isVisible(), "tag for reddit.com");
  await r.click("#tab-tag .tag-x");
  ok(await r.locator(tag).isHidden() && (await r.getAttribute("#domain", "placeholder")).includes("youtube.com"), "the example text is back");
  await r.click("#add-form button[type=submit]");
  await sleep(300);
  eq((await store("sites")).sites.length, 0, "Block on an empty box adds nothing");
  await r.close();

  // No tag on a page that isn't a website.
  const q = await onSite("chrome://newtab/");
  await sleep(300);
  ok(await q.locator(tag).isHidden(), "nothing to offer on a browser page");
  await q.close();
});

await test("popup: remove deletes the site and shows the empty state", async () => {
  await setStore({ sites: [site("youtube.com")] });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await p.locator(".item .remove").click();
  await waitFor(async () => ((await store("sites")).sites || []).length === 0, "removed");
  eq(await p.locator("#list .item").count(), 0, "the list is empty");
  ok(await p.locator("#list-end #add-group").isVisible(), "with no groups, Add group closes the list");
  eq(await p.textContent("#summary"), "Nothing blocked. Living dangerously.", "summary");
  await waitFor(async () => (await rules()).length === 0, "rule removed");
});

await test("bug2: popup shows an active wheel pass and stops counting it as blocked", async () => {
  await setStore({ sites: [site("youtube.com"), site("reddit.com")], passes: { "youtube.com": Date.now() + 60000 } });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await waitFor(async () => (await p.locator(".item").count()) === 2, "two items");
  eq(await p.textContent("#summary"), "1 of 2 sites blocked right now", "summary");
  eq(await p.locator(".item .pill").allTextContents(), ["Wheel pass", "Blocked"], "pills");
  await setStore({ passes: {} }); // pass ends while the popup is open
  await waitFor(async () => (await p.textContent("#summary")) === "2 of 2 sites blocked right now", "summary updates live");
  eq(await p.locator(".item .pill").allTextContents(), ["Blocked", "Blocked"], "pills after pass");
});

// ---------------------------------------------------------------- blocking
await test("blocking: blocked site and its subdomain go to the blocked page, others load", async () => {
  await setStore({ sites: [site("blockme.test")] });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await ctx.newPage();
  await visit(p, `http://blockme.test:${PORT}/some/path?x=1`);
  await waitFor(() => isBlockedPage(p, "blockme.test"), "redirect to blocked page");
  await visit(p, `http://fine.test:${PORT}/`);
  eq(await p.title(), `OK fine.test:${PORT}`, "unblocked site loads after a block");
  await visit(p, `http://m.blockme.test:${PORT}/`);
  await waitFor(() => isBlockedPage(p, "blockme.test"), "subdomain redirect");
  await p.waitForLoadState("load"); await sleep(300);
  await visit(p, `http://fine.test:${PORT}/`);
  eq(await p.title(), `OK fine.test:${PORT}`, "unblocked site loads");
  await visit(p, `http://notblockme.test:${PORT}/`); // must not match by suffix only
  eq(await p.title(), `OK notblockme.test:${PORT}`, "lookalike domain loads");
});

await test("blocking: a tab already open is kicked when its site gets blocked", async () => {
  const p = await ctx.newPage();
  await visit(p, `http://later.test:${PORT}/`);
  eq(await p.title(), `OK later.test:${PORT}`, "loads before block");
  await setStore({ sites: [site("later.test")] });
  await waitFor(() => isBlockedPage(p, "later.test"), "open tab kicked");
});

await test("blocking: paused and off-schedule sites are not blocked", async () => {
  const today = new Date().getDay(), other = (today + 3) % 7;
  await setStore({ sites: [site("paused.test", { enabled: false }), site("offday.test", { schedule: { days: [other], start: "00:00", end: "00:00" } })] });
  await sleep(600);
  eq(await rules(), [], "no rules");
  const p = await ctx.newPage();
  await visit(p, `http://paused.test:${PORT}/`); eq(await p.title(), `OK paused.test:${PORT}`, "paused loads");
  await visit(p, `http://offday.test:${PORT}/`); eq(await p.title(), `OK offday.test:${PORT}`, "off-day loads");
});

await test("bug3: a schedule starts blocking at its start time (within 3 s)", async () => {
  let now = new Date();
  if (now.getSeconds() > 50) { await sleep((61 - now.getSeconds()) * 1000); now = new Date(); }
  const start = new Date(now); start.setSeconds(0, 0); start.setMinutes(start.getMinutes() + 1);
  const end = new Date(start.getTime() + 5 * 60000);
  const hm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  await setStore({ sites: [site("sched.test", { schedule: { days: [start.getDay()], start: hm(start), end: hm(end) } })] });
  await sleep(500);
  eq(await rules(), [], "not blocked before the start time");
  const p = await ctx.newPage();
  await visit(p, `http://sched.test:${PORT}/`);
  eq(await p.title(), `OK sched.test:${PORT}`, "loads before start");
  await waitFor(async () => (await rules()).length === 1, "rule at start time", start.getTime() - Date.now() + 70000, 200);
  const late = Date.now() - start.getTime();
  console.log(`      block began ${late} ms after the scheduled minute`);
  ok(late >= -300 && late <= 3000, `block began ${late} ms after start`);
  await waitFor(() => isBlockedPage(p, "sched.test"), "open tab kicked at start");
});

// ---------------------------------------------------------------- blocked page
await test("blocked page: shows site, counts attempts, buttons behave", async () => {
  await setStore({ sites: [site("blockme.test")] });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await ctx.newPage();
  await visit(p, `http://blockme.test:${PORT}/`);
  await waitFor(() => isBlockedPage(p, "blockme.test"), "blocked page");
  await p.waitForLoadState("load");
  await waitFor(async () => (await p.textContent("#site")) === "blockme.test", "site name");
  eq(await p.textContent("#headline"), "You blocked this site", "reason as the headline");
  ok(await p.locator("#status").isHidden(), "nothing more to explain");
  eq(await p.textContent("#count"), "1 try today", "first try");
  const line = await p.textContent("#roast");
  ok(line.length > 5 && !line.includes("blockme.test"), "Hoot says a line without repeating the site");
  await p.click("#guard");
  ok((await p.textContent("#roast")) !== line, "clicking Hoot changes the line");
  for (const id of ["unblock", "idea", "clock", "verdict"]) eq(await p.locator(`#${id}`).count(), 0, `#${id} is gone`);
  await visit(p, `http://blockme.test:${PORT}/`);
  await waitFor(() => isBlockedPage(p, "blockme.test"), "blocked again");
  await p.waitForLoadState("load");
  await waitFor(async () => (await p.textContent("#count")) === "2 tries today", "second try");
  eq((await store("tries")).tries, undefined, "no history of tries while Insights is off");
  eq((await store("sites")).sites.length, 1, "still blocked");
  // Back to work leaves the blocked page
  await p.click("#back");
  await waitFor(() => !p.url().includes("blocked.html"), "left the blocked page");
});

await test("wheel: the close button is clickable across its whole face", async () => {
  const p = await ctx.newPage(); await p.goto(ext("blocked/blocked.html?site=example.com"));
  await p.click("#wheel-open");
  await sleep(500);
  const hits = await p.evaluate(() => {
    const b = document.getElementById("wheel-close").getBoundingClientRect();
    return [[.5, .5], [.2, .2], [.8, .2], [.2, .8], [.8, .8]].map(([fx, fy]) => document.elementFromPoint(b.left + b.width * fx, b.top + b.height * fy)?.id || "other");
  });
  eq(hits, Array(5).fill("wheel-close"), "element under the close button");
  await p.click("#wheel-close");
  ok(await p.locator("#wheel-modal").isHidden(), "wheel closed");
});

await test("wheel: keeps its own look, whatever the page around it looks like", async () => {
  const p = await ctx.newPage(); await p.goto(ext("blocked/blocked.html?site=example.com"));
  await p.click("#wheel-open");
  await waitFor(async () => (await p.textContent("#wheel-result")) === "Feeling lucky?", "wheel ready");
  const css = (sel, prop) => p.evaluate(([s, k]) => getComputedStyle(document.querySelector(s))[k], [sel, prop]);
  eq([await css("#wheel-result", "fontSize"), await css("#wheel-result", "lineHeight")], ["16px", "24px"], "text size");
  eq(await css(".casino .muted", "color"), "rgb(139, 145, 163)", "small text color");
  eq(await css("#wheel-close", "fontWeight"), "400", "close button");
  const gold = await css("#wheel-spin", "backgroundImage");
  ok(gold.includes("255, 204, 77"), `SPIN is gold: ${gold}`);
  await p.hover("#wheel-spin"); await sleep(300);
  eq(await css("#wheel-spin", "backgroundImage"), gold, "SPIN stays gold on hover");
});

await test("blocked page: no site parameter hides the wheel", async () => {
  const p = await ctx.newPage(); await p.goto(ext("blocked/blocked.html"));
  ok(await p.locator("#wheel-open").isHidden(), "wheel button hidden");
  eq(await p.textContent("#site"), "this site", "fallback name");
});

// ---------------------------------------------------------------- wheel
async function openBlocked(domain) {
  const p = await ctx.newPage();
  await visit(p, `http://${domain}:${PORT}/`);
  await waitFor(() => isBlockedPage(p, domain), "blocked page");
  await p.waitForLoadState("load");
  return p;
}
/** Spin with the random outcome forced: r=0 lands on the pass, r=0.99 on "Nothing". */
async function spin(p, r) {
  await p.evaluate((v) => { Math.random = () => v; }, r);
  await p.click("#wheel-open");
  await waitFor(async () => (await p.textContent("#wheel-result")) === "Feeling lucky?", "wheel ready");
  await p.click("#wheel-spin");
}

await test("wheel: a losing spin gives no pass and starts the 20-minute cooldown", async () => {
  // The first spin of the day always wins, so this is the second one.
  await setStore({ sites: [site("blockme.test")], spinDay: { key: todayKey(), counts: { "blockme.test": 1 } } });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await openBlocked("blockme.test");
  await spin(p, 0.99);
  await waitFor(async () => (await p.textContent("#wheel-result")).includes("absolutely nothing"), "losing result", 12000);
  const s = await store(["passes", "spins", "spinDay"]);
  eq(Object.keys(s.passes || {}), [], "no pass");
  ok(s.spins["blockme.test"] > Date.now() - 20000, "cooldown stamp");
  eq(s.spinDay.counts["blockme.test"], 2, "spin counted");
  await p.click("#wheel-close"); await p.click("#wheel-open");
  await waitFor(async () => (await p.textContent("#wheel-result")).includes("confiscated the wheel"), "cooldown message");
  ok(await p.locator("#wheel-spin").isDisabled(), "spin disabled");
  eq(await rules(), ["||blockme.test^"], "still blocked");
});

await test("cutscene: the video is small and is not loaded until it is played", async () => {
  ok(fs.statSync(path.join(EXT, "art/cutscene.webm")).size < 160 * 1024, "cutscene.webm is under 160 KiB");
  await setStore({ sites: [site("blockme.test")] });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await openBlocked("blockme.test");
  await sleep(1000);
  const state = () => p.evaluate(() => { const v = document.getElementById("cutscene"); return { ready: v.readyState, asked: performance.getEntriesByType("resource").some((e) => e.name.endsWith("cutscene.webm")) }; });
  eq(await state(), { ready: 0, asked: false }, "nothing loaded when the page opens");
  await p.click("#wheel-open"); await sleep(500);
  eq(await state(), { ready: 0, asked: false }, "nothing loaded when the wheel opens");
  // It still decodes and plays in this browser.
  const played = await p.evaluate(async () => { const v = document.getElementById("cutscene"); v.muted = true; v.hidden = false; await v.play(); return { w: v.videoWidth, h: v.videoHeight, sec: Math.round(v.duration) }; });
  eq(played, { w: 960, h: 540, sec: 5 }, "plays on demand");
});

async function jackpotTest(domain, tamper, expectDomains, maxMs) {
  await setStore({ sites: expectDomains.map((d) => site(d)) });
  await waitFor(async () => (await rules()).length === expectDomains.length, "rules");
  const p = await openBlocked(domain);
  if (tamper) await p.evaluate(tamper);
  // Note every message and every confetti piece, however briefly they show.
  const seen = [];
  await p.exposeFunction("noteSeen", (t) => { seen.push(t); });
  await p.evaluate(() => {
    const el = document.getElementById("wheel-result");
    new MutationObserver(() => window.noteSeen(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
    new MutationObserver((list) => { if (list.some((m) => [...m.addedNodes].some((n) => n.parentElement?.id === "confetti"))) window.noteSeen("RAIN"); }).observe(document.body, { childList: true, subtree: true });
  });
  const t0 = Date.now();
  await spin(p, 0);
  await waitFor(async () => (await p.textContent("#wheel-result").catch(() => "")).includes("JACKPOT"), "jackpot text", 12000);
  let played = 0;
  await waitFor(async () => {
    played = Math.max(played, await p.evaluate(() => document.getElementById("cutscene").currentTime).catch(() => played));
    const { passes = {} } = await store("passes");
    return Object.keys(passes).length > 0;
  }, "pass granted", maxMs, 150);
  const took = Date.now() - t0, granted = Date.now();
  await waitFor(() => !p.url().includes("blocked.html"), "left the blocked page", 8000, 50);
  const wait = Date.now() - granted;
  console.log(`      site opened ${wait} ms after the pass`);
  ok(wait < 2000, `site opens right after the pass, no countdown (took ${wait} ms)`);
  ok(!seen.some((t) => t.includes("Opening in")), "no countdown message");
  ok(!seen.includes("RAIN"), "no emoji rain");
  const { passes } = await store("passes");
  eq(Object.keys(passes).sort(), [...expectDomains].sort(), "pass domains");
  for (const d of expectDomains) ok(passes[d] > Date.now() + 4.5 * 60000 && passes[d] < Date.now() + 5.1 * 60000, `5-minute pass for ${d}`);
  await waitFor(async () => (await rules()).length === 0, "block rules lifted");
  await waitFor(() => p.url() === `http://${domain}:${PORT}/`, "tab sent back to the address it came from", 8000);
  eq(await p.title(), `OK ${domain}:${PORT}`, "site loaded");
  ok(!p.url().includes("blocked.html"), "not on the blocked page");
  return { took, played };
}

await test("wheel: a won 'Spin again' is still there after closing and reopening the wheel", async () => {
  await setStore({ sites: [site("blockme.test")], spinDay: { key: todayKey(), counts: { "blockme.test": 1 } }, spins: {}, passes: {} });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await openBlocked("blockme.test");
  await spin(p, 0.5); // lands in the "Spin again" slice
  await waitFor(async () => (await p.textContent("#wheel-spin")) === "SPIN AGAIN" && (await p.locator("#wheel-spin").isEnabled()), "spin again offered", 12000);
  await p.click("#wheel-close");
  await p.click("#wheel-open");
  await sleep(400);
  ok(await p.locator("#wheel-spin").isEnabled(), "the free spin can still be used");
  ok(!(await p.textContent("#wheel-result")).includes("confiscated"), "and the wheel doesn't say to wait");
  await p.close();
});

// `slow` holds the blocked page back, so the hours end before it has read why it is shown.
const scheduleEnds = (slow) => async () => {
  const at = (h) => `${String((new Date().getHours() + h + 24) % 24).padStart(2, "0")}:${String(new Date().getMinutes()).padStart(2, "0")}`;
  const days = [0, 1, 2, 3, 4, 5, 6];
  await setStore({ sites: [site("sched.test", { schedule: { days, start: at(-1), end: at(1) } })], insights: { on: false } });
  await waitFor(async () => (await rules()).length === 1, "blocked during its hours");
  const p = await ctx.newPage();
  if (slow) await (await ctx.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: 20 });
  await visit(p, `http://sched.test:${PORT}/page?x=1`);
  await waitFor(() => isBlockedPage(p, "sched.test"), "blocked page", 8000, 5);
  // The hours are over (here: moved away from now, which is what the clock does by itself).
  const ready = await p.evaluate(() => document.body.dataset.ready || "").catch(() => "?"), headline = await p.textContent("#headline").catch(() => "?");
  await setStore({ sites: [site("sched.test", { schedule: { days, start: at(2), end: at(3) } })] });
  try {
    await waitFor(async () => (await p.title()) === `OK sched.test:${PORT}` && p.url().endsWith("/page?x=1"), "back on the page it came from", 8000);
  } catch (e) {
    const now = await p.evaluate(() => ({ ready: document.body.dataset.ready || "", headline: document.getElementById("headline")?.textContent, url: location.href })).catch((x) => x.message);
    throw new Error(`${e.message} | before the change: ready="${ready}" headline="${headline}" | after: ${JSON.stringify(now)} | rules: ${(await rules()).length}`);
  }
  await p.close();
};
await test("blocked page: when a schedule ends while the page is open, the tab goes back to the site", scheduleEnds(false));
await test("blocked page: when a schedule ends just as the page opens, the tab still goes back to the site", scheduleEnds(true));

await test("wheel: all the addresses of one site share one guaranteed spin and one cooldown", async () => {
  // amazon.com and amazon.de are one Quick add site. The first spin of the day was used on amazon.com.
  await setStore({ sites: [site("amazon.com"), site("amazon.de")], spinDay: { key: todayKey(), counts: { "amazon.com": 1 } }, spins: {}, passes: {} });
  await waitFor(async () => (await rules()).length === 2, "rules");
  const p = await openBlocked("amazon.de");
  await spin(p, 0.99);
  await waitFor(async () => (await p.textContent("#wheel-result")).includes("absolutely nothing"), "an ordinary spin, not a second sure win", 12000);
  const s = await store(["passes", "spins", "spinDay"]);
  eq(Object.keys(s.passes || {}), [], "no pass");
  eq(s.spinDay.counts, { "amazon.com": 2 }, "counted for the site as a whole");
  ok(s.spins["amazon.com"] > Date.now() - 20000 && !s.spins["amazon.de"], "one cooldown for the site as a whole");
  await p.close();
});

await test("insights: old days are dropped even while Insights is off", async () => {
  await setStore({ insights: { on: false }, "act:2025-01-01": { s: { "a.com": 60 } }, tries: { "2025-01-01": { "a.com": 2 } }, sites: [] });
  await api(() => chrome.storage.session.remove("cleaned"));
  await setStore({ sites: [site("any.test")] }); // any change makes the background do its round
  await waitFor(async () => !(await store("act:2025-01-01"))["act:2025-01-01"] && !Object.keys((await store("tries")).tries || {}).length, "the old day and its tries are gone");
});

await test("keyboard: the popup's row controls have names, and the focused one can be seen", async () => {
  await setStore({ sites: [site("youtube.com")] });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  eq(await p.locator(".item .enabled").getAttribute("aria-label"), "Enable / pause: youtube.com", "the switch, with the site it belongs to");
  eq(await p.locator(".item .toggle-edit").getAttribute("aria-label"), "Schedule or daily limit: youtube.com", "the clock button");
  eq(await p.locator(".item .toggle-edit").getAttribute("aria-expanded"), "false", "the clock button says its editor is closed");
  eq(await p.locator(".item .remove").getAttribute("aria-label"), "Remove: youtube.com", "the remove button");
  const ring = (sel) => p.locator(sel).evaluate((el) => { const c = getComputedStyle(el); return c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0; });
  await p.locator(".item .toggle-edit").focus();
  await p.keyboard.press("Tab");
  ok(await p.evaluate(() => document.activeElement.classList.contains("enabled")), "Tab reaches the switch");
  ok(await ring(".item .switch span"), "the switch shows where the keyboard is");
  eq(await p.locator("#focus-btn").getAttribute("aria-expanded"), "false", "the Focus button says its panel is closed");
  await p.click("#focus-btn");
  eq(await p.locator("#focus-btn").getAttribute("aria-expanded"), "true", "and open");
  await p.locator("#focus-mode button[data-mode=all]").click();
  eq(await p.locator("#focus-mode button[data-mode=all]").getAttribute("aria-pressed"), "true", "a chosen button says it is chosen");
  eq(await p.locator("#focus-mode button[data-mode=list]").getAttribute("aria-pressed"), "false", "and the other one says it is not");
  await p.locator("#allow-form button").focus();
  await p.keyboard.press("Shift+Tab");
  ok(await ring("#allow-input"), "so does the allowed-sites field");
  await p.locator("#focus-mins button[data-min='50']").focus();
  await p.keyboard.press("Tab");
  ok(await ring("#focus-custom"), "and the custom minutes field");
  await p.locator(".item .toggle-edit").first().click();
  await p.locator(".item .editor [data-mode=limit]").first().click();
  await p.locator(".item .limit-row button[data-limit='15']").first().click();
  eq(await p.locator(".item .limit-row button[data-limit='15']").first().getAttribute("aria-pressed"), "true", "the chosen daily limit says it is chosen");
  eq(await p.locator(".item .limit-row button[data-limit='60']").first().getAttribute("aria-pressed"), "false", "the others say they are not");
  eq(await p.locator(".item .limit-row").first().getAttribute("aria-label"), "min a day", "the limit buttons say what their numbers are");
  eq(await p.locator(".item .limit-min").first().getAttribute("aria-label"), "min a day", "and so does the minutes field");
  await p.close();
});

await test("keyboard: the wheel opens as a dialog, takes the focus, closes with Escape and says its result aloud", async () => {
  await setStore({ sites: [site("blockme.test")], spins: {}, passes: {} });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await openBlocked("blockme.test");
  eq(await p.locator("#wheel-modal").getAttribute("role"), "dialog", "a dialog");
  eq(await p.locator("#wheel-modal").getAttribute("aria-modal"), "true", "a modal one");
  eq(await p.locator("#wheel-modal").getAttribute("aria-labelledby"), "wheel-title", "named by its title");
  eq(await p.locator("#wheel-result").getAttribute("aria-live"), "polite", "the result is announced");
  await p.locator("#wheel-open").focus();
  await p.keyboard.press("Enter");
  await waitFor(() => p.evaluate(() => document.activeElement?.id === "wheel-spin"), "the focus moves into the wheel");
  await p.keyboard.press("Tab");
  eq(await p.evaluate(() => document.activeElement?.id), "wheel-close", "Tab from the last button goes round to Close, not out to the browser");
  await p.keyboard.press("Shift+Tab");
  eq(await p.evaluate(() => document.activeElement?.id), "wheel-spin", "Shift+Tab from Close goes round to SPIN");
  await p.keyboard.press("Escape");
  await waitFor(() => p.locator("#wheel-modal").isHidden(), "Escape closes it");
  ok(await p.evaluate(() => document.activeElement?.id === "wheel-open"), "and the focus goes back to the button that opened it");
  await p.close();
});

await test("background: a round that changes nothing doesn't rewrite the block rules", async () => {
  await setStore({ sites: [site("same.test")], insights: { on: false } });
  await waitFor(async () => (await rules()).length === 1, "rule");
  await sleep(600);
  await swEval(() => { const dnr = chrome.declarativeNetRequest, real = dnr.updateDynamicRules.bind(dnr); globalThis.rewrites = 0; dnr.updateDynamicRules = (x) => { globalThis.rewrites++; return real(x); }; });
  await setStore({ sites: [site("same.test", { note: "same rule, other detail" })] });
  await sleep(1200);
  eq(await swEval(() => globalThis.rewrites), 0, "rules left alone");
  await setStore({ sites: [site("same.test"), site("more.test")] });
  await waitFor(async () => (await rules()).length === 2, "a real change still goes through");
});

await test("popup: a list changed somewhere else shows up, and the next click doesn't undo it", async () => {
  await setStore({ sites: [site("one.test")] });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  await waitFor(async () => (await p.locator(".item").count()) === 1, "one site");
  await setStore({ sites: [site("one.test"), site("two.test")] }); // added from the Insights page, or by loading a backup
  await waitFor(async () => (await p.locator(".item").count()) === 2, "the popup shows the new site");
  await p.locator(".item .switch").first().click();
  await waitFor(async () => (await store("sites")).sites.some((s) => s.enabled === false), "the switch is saved");
  eq((await store("sites")).sites.map((s) => s.domain).sort(), ["one.test", "two.test"], "and the other site is still on the list");
  await p.close();
});

await test("wheel: with 'reduce motion' set, the spin is short", async () => {
  await setStore({ sites: [site("blockme.test")], spinDay: { key: todayKey(), counts: { "blockme.test": 1 } }, spins: {}, passes: {} });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await openBlocked("blockme.test");
  await p.emulateMedia({ reducedMotion: "reduce" });
  await spin(p, 0.99);
  await waitFor(async () => (await p.textContent("#wheel-result")).includes("absolutely nothing"), "result within 2.5 seconds, not after the 6.5 second spin", 2500);
  eq(await p.evaluate(() => getComputedStyle(document.querySelector("#wheel-modal .bulb, #wheel .bulb, .bulb") || document.body).animationName), "none", "the lights hold still");
  await p.close();
});

await test("block: the same site written with a dot after its name is blocked too", async () => {
  await setStore({ sites: [site("dot.test"), site("part.test", { path: "/shorts" })] });
  await waitFor(async () => (await rules()).length === 2, "rules");
  eq(await allRules(), ["||dot.test.^", "||dot.test^", "||part.test./shorts^", "||part.test/shorts^"], "each rule has its twin");
  const p = await ctx.newPage();
  await visit(p, `http://dot.test.:${PORT}/`);
  await waitFor(() => isBlockedPage(p, "dot.test"), "the blocked page, not the site");
  await visit(p, `http://part.test.:${PORT}/shorts/abc`);
  await waitFor(() => isBlockedPage(p, "part.test/shorts"), "a blocked part too");
  await p.close();
});

await test("wheel: jackpot plays the cutscene, then gives a 5-minute pass", async () => {
  const { took, played } = await jackpotTest("blockme.test", null, ["blockme.test"], 25000);
  console.log(`      pass after ${took} ms, cutscene reached ${played.toFixed(1)} s`);
  ok(played > 4, `cutscene played to the end (reached ${played.toFixed(1)} s)`);
});

await test("wheel: the first spin of the day on a site always wins, even with the worst luck", async () => {
  // Spins yesterday, or today on another site, don't use up this site's first spin.
  for (const spinDay of [{ key: "2020-01-01", counts: { "blockme.test": 5 } }, { key: todayKey(), counts: { "other.test": 3 } }]) {
    await api(() => chrome.storage.local.clear());
    await waitFor(async () => (await rules()).length === 0, "clean start");
    await setStore({ sites: [site("blockme.test")], spinDay });
    await waitFor(async () => (await rules()).length === 1, "rule");
    const p = await openBlocked("blockme.test");
    await spin(p, 0.999999);
    await waitFor(async () => /JACKPOT|[a-z]\.( |$)/i.test(await p.textContent("#wheel-result")), "the wheel stops", 12000);
    const text = await p.textContent("#wheel-result");
    ok(text.includes("JACKPOT"), `it wins (got: ${text})`);
    eq(await p.getAttribute(".slice.hit", "data-i"), "0", "the wheel stops on the pass slice");
    await p.close();
  }
});

await test("bug4: a pass won on x.com also unlocks twitter.com", async () => {
  await jackpotTest("x.com", null, ["x.com", "twitter.com"], 25000);
  const p = await ctx.newPage();
  await visit(p, `http://twitter.com:${PORT}/`);
  eq(await p.title(), `OK twitter.com:${PORT}`, "twitter.com opens during the pass");
});

await test("bug1: jackpot still gives the pass when the cutscene file fails to load", async () => {
  const { took } = await jackpotTest("blockme.test", () => { document.getElementById("cutscene").src = "/art/missing.webm"; }, ["blockme.test"], 20000);
  console.log(`      pass after ${took} ms`);
});

await test("bug1: jackpot still gives the pass when the browser refuses to play the cutscene", async () => {
  const { took } = await jackpotTest("blockme.test", () => { document.getElementById("cutscene").play = () => Promise.reject(new Error("NotAllowedError")); }, ["blockme.test"], 20000);
  console.log(`      pass after ${took} ms`);
});

await test("bug1: jackpot still gives the pass when the cutscene stalls forever", async () => {
  const { took } = await jackpotTest("blockme.test", () => { document.getElementById("cutscene").play = () => Promise.resolve(); }, ["blockme.test"], 35000);
  console.log(`      pass after ${took} ms`);
});

await test("pass: when a pass runs out the block returns and the open tab is kicked", async () => {
  await setStore({ sites: [site("passy.test")], passes: { "passy.test": Date.now() + 4000 } });
  await sleep(500);
  eq(await rules(), [], "no rule during the pass");
  const p = await ctx.newPage();
  await visit(p, `http://passy.test:${PORT}/`);
  eq(await p.title(), `OK passy.test:${PORT}`, "site opens during the pass");
  await waitFor(() => isBlockedPage(p, "passy.test"), "kicked when the pass ends", 12000);
  eq(await rules(), ["||passy.test^"], "rule back");
  eq(Object.keys((await store("passes")).passes), [], "expired pass cleaned up");
});


// ---------------------------------------------------------------- part of a site
const popup = async () => { const p = await ctx.newPage(); await p.goto(ext("popup/popup.html")); return p; };
// A tab on the blocked page may be going back by itself at the same moment, so wait for the title instead of reading it once.
const loads = async (p, url, what) => { await visit(p, url); await waitFor(async () => (await p.title()) === `OK ${new URL(url).host}`, what); };

await test("path: typing youtube.com/shorts adds only that part; a pasted link still means the whole site", async () => {
  const p = await popup();
  await p.fill("#domain", "YouTube.com/Shorts/"); await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await p.locator(".item .domain").allTextContents()).join() === "youtube.com/shorts", "list shows youtube.com/shorts");
  eq((await store("sites")).sites.map((x) => [x.domain, x.path]), [["youtube.com", "/shorts"]], "stored entry");
  await waitFor(async () => (await rules()).join() === "||youtube.com/shorts^", "rule for the path");
  await p.fill("#domain", "youtube.com/shorts"); await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await p.textContent("#error")).includes("youtube.com/shorts is already"), "duplicate path error");
  await p.fill("#domain", "https://www.youtube.com/watch?v=1"); await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await rules()).join() === "||youtube.com/shorts^,||youtube.com^", "whole site added next to the path");
  await p.fill("#domain", "youtube.com/a b"); await p.click("#add-form button[type=submit]");
  await waitFor(async () => (await p.textContent("#error")).includes("doesn't look like a domain"), "bad path refused");
  eq((await store("sites")).sites.length, 2, "nothing else added");
});

await test("path: only that part of the site is blocked, the rest loads", async () => {
  await setStore({ sites: [site("vid.test", { path: "/shorts" })] });
  await waitFor(async () => (await rules()).join() === "||vid.test/shorts^", "rule");
  const p = await ctx.newPage();
  await loads(p, "http://vid.test/", "home page loads");
  await loads(p, "http://vid.test/watch?v=1", "another part loads");
  await loads(p, "http://vid.test/shortsx", "lookalike path loads");
  await loads(p, "http://other.test/shorts/1", "same path on another site loads");
  for (const u of ["http://vid.test/shorts", "http://vid.test/shorts/abc?x=1", "http://www.vid.test/Shorts/abc", "http://m.vid.test/shorts/"]) {
    let err = ""; try { await p.goto(u, { waitUntil: "domcontentloaded" }); } catch (e) { err = e.message; }
    ok(err.includes("ERR_BLOCKED_BY_CLIENT"), `${u} is stopped by the block rule itself (got: ${err.split("\n")[0]})`);
    await waitFor(() => isBlockedPage(p, "vid.test/shorts"), `${u} goes to the blocked page`);
    await p.waitForLoadState("load"); await sleep(200);
    await loads(p, "http://vid.test/", "home page still loads");
  }
});

await test("path: moving to the blocked part inside the page (no reload) is caught too", async () => {
  await setStore({ sites: [site("vid.test", { path: "/shorts" })] });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await ctx.newPage();
  await loads(p, "http://vid.test/", "home page loads");
  await p.evaluate(() => history.pushState({}, "", "/watch"));
  await sleep(600);
  ok(!p.url().includes("blocked.html"), "in-page move to an open part is left alone");
  await p.evaluate(() => history.pushState({}, "", "/shorts/abc"));
  await waitFor(() => isBlockedPage(p, "vid.test/shorts"), "in-page move to the blocked part is kicked");
  await p.waitForLoadState("load");
  await waitFor(async () => (await p.textContent("#site")) === "vid.test/shorts", "blocked page names the part");
});

await test("path: the YouTube Shorts chip adds and removes just Shorts", async () => {
  const p = await popup();
  await p.locator(".chip", { hasText: /^YouTube Shorts$/ }).click();
  await waitFor(async () => (await rules()).join() === "||youtube.com/shorts^", "Shorts rule");
  ok(await p.locator(".chip.sel", { hasText: /^YouTube Shorts$/ }).count() === 1, "Shorts chip selected");
  ok(await p.locator(".chip.sel", { hasText: /^YouTube$/ }).count() === 0, "YouTube chip not selected");
  ok((await p.locator(".chip", { hasText: /^YouTube Shorts$/ }).locator("img").getAttribute("src")).endsWith("icons/sites/youtube.com.png"), "chip icon");
  await p.locator(".chip", { hasText: /^YouTube$/ }).click();
  await waitFor(async () => (await rules()).join() === "||youtube.com/shorts^,||youtube.com^", "both rules");
  await p.locator(".chip", { hasText: /^YouTube Shorts$/ }).click();
  await waitFor(async () => (await rules()).join() === "||youtube.com^", "only YouTube left");
});

await test("path: a wheel pass won on a blocked part opens that part", async () => {
  await setStore({ sites: [site("vid.test", { path: "/shorts" })] });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await ctx.newPage();
  await visit(p, "http://vid.test/shorts/abc");
  await waitFor(() => isBlockedPage(p, "vid.test/shorts"), "blocked page");
  await p.waitForLoadState("load");
  await spin(p, 0);
  await waitFor(async () => Object.keys((await store("passes")).passes || {}).join() === "vid.test/shorts", "pass for the part", 25000, 150);
  await waitFor(async () => (await rules()).length === 0, "rule lifted");
  await waitFor(() => p.url() === "http://vid.test/shorts/abc", "tab sent back to the exact address it came from", 8000);
});

// ---------------------------------------------------------------- focus session
await test("focus: the panel remembers its setup, and the allowed sites can be edited", async () => {
  const p = await popup();
  ok(await p.locator("#focus-panel").isHidden(), "panel closed at first");
  await p.click("#focus-btn");
  eq(await p.textContent("#focus-start"), "Start 25-minute focus", "default 25 minutes");
  eq(await p.locator("#focus-setup .row-name").allTextContents(), ["How long", "What to block"], "each row of choices says what it chooses");
  eq(await p.locator("#focus-mode button").allTextContents(), ["My list", "Everything"], "the choices");
  // Only Start is filled with colour, so a chosen option isn't taken for a second button.
  const fill = (sel) => p.locator(sel).evaluate((el) => getComputedStyle(el).backgroundColor);
  for (const sel of ["#focus-mins button.sel", "#focus-mode button.sel"]) ok(/^rgba\(.*, 0\.\d+\)$/.test(await fill(sel)), `${sel} is tinted, not filled: ${await fill(sel)}`);
  // With the panel open the popup can pass Chrome's 600px limit and scroll. The bar is thin and dark, like the popup.
  eq(await p.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth), "thin", "thin scroll bar");
  ok(await p.locator("#focus-start").isDisabled(), "cannot start on an empty list");
  ok((await p.textContent("#focus-hint")).includes("list is empty"), "empty list hint");
  await p.locator("#focus-mins button[data-min='50']").click();
  eq(await p.textContent("#focus-start"), "Start 50-minute focus", "50 minutes");
  await p.fill("#focus-custom", "90");
  await waitFor(async () => (await p.textContent("#focus-start")) === "Start 90-minute focus", "custom minutes");
  await p.fill("#focus-custom", "9999");
  await waitFor(async () => (await p.textContent("#focus-start")) === "Start 180-minute focus", "capped at 180");
  ok(await p.locator("#focus-allow").isHidden(), "allowed sites hidden in list mode");
  await p.locator("#focus-mode button[data-mode=all]").click();
  ok(await p.locator("#focus-allow").isVisible(), "allowed sites shown");
  ok(await p.locator("#focus-start").isEnabled(), "can start when blocking everything");
  for (const d of ["https://Docs.Google.com/document/1", "not a site", "localhost", "docs.google.com"]) { await p.fill("#allow-input", d); await p.press("#allow-input", "Enter"); await sleep(150); }
  eq((await store("focusAllow")).focusAllow, ["docs.google.com", "localhost"], "allowed sites saved, normalised, no duplicates");
  await p.locator(".chip.allowed", { hasText: "localhost" }).click();
  await waitFor(async () => (await store("focusAllow")).focusAllow.join() === "docs.google.com", "allowed site removed");
  eq((await store("focusPrefs")).focusPrefs, { minutes: 180, mode: "all" }, "setup saved");
  const p2 = await popup(); await p2.click("#focus-btn");
  eq(await p2.textContent("#focus-start"), "Start 180-minute focus", "setup remembered");
  eq(await p2.locator(".chip.allowed").allTextContents(), ["docs.google.com"], "allowed sites remembered");
  eq(await rules(), [], "nothing blocked before starting");
});

await test("focus: block my list overrides paused, off-schedule and limits, keeps wheel passes, and locks the list", async () => {
  const other = (new Date().getDay() + 3) % 7;
  await setStore({
    sites: [site("paused.test", { enabled: false }), site("offday.test", { schedule: { days: [other], start: "00:00", end: "00:00" } }), site("limited.test", { limit: 30 }), site("passy.test")],
    passes: { "passy.test": Date.now() + 120000 },
  });
  await sleep(500);
  eq(await rules(), [], "nothing blocked before the session");
  const p = await popup();
  await p.click("#focus-btn"); await p.click("#focus-start");
  ok(await p.locator("#focus-confirm").isVisible() && await p.locator("#focus-setup").isHidden(), "asks before starting");
  eq(await p.textContent("#confirm-title"), "Lock in for 25 minutes?", "confirm title");
  ok((await p.textContent("#confirm-what")).startsWith("Your whole list will be blocked until"), "confirm text");
  ok((await p.textContent("#focus-confirm")).includes("Ending early takes a 60-second wait"), "confirm warning");
  eq((await store("focus")).focus, undefined, "not started yet");
  await p.click("#confirm-back");
  ok(await p.locator("#focus-setup").isVisible() && await p.locator("#focus-confirm").isHidden(), "go back returns to the setup");
  eq((await store("focus")).focus, undefined, "going back starts nothing");
  await p.click("#focus-start"); await p.click("#confirm-go");
  const { focus } = await store("focus");
  eq(focus.mode, "list", "mode");
  ok(Math.abs(focus.until - Date.now() - 25 * 60000) < 5000, "ends in 25 minutes");
  await waitFor(async () => (await rules()).length === 3, "all entries blocked, except the one with a wheel pass");
  ok(/^🎯 2[45]:\d\d$/.test(await p.textContent("#focus-btn")), `countdown on the button (${await p.textContent("#focus-btn")})`);
  ok(await p.locator("#focus-setup").isHidden() && await p.locator("#focus-running").isVisible(), "running view");
  ok((await p.textContent("#focus-what")).includes("Your whole list is blocked until"), "running text");
  eq(await p.locator(".item .pill").allTextContents(), ["Focus", "Focus", "Focus", "Wheel pass"], "pills");
  eq(await p.textContent("#summary"), "3 of 4 sites blocked right now", "summary");
  // nothing can be removed, paused or edited
  await p.locator(".item .remove").first().click({ force: true });
  await p.locator(".item .toggle-edit").first().click({ force: true });
  await p.evaluate(() => { const c = document.querySelector(".item .enabled"); c.checked = !c.checked; c.dispatchEvent(new Event("change")); });
  await sleep(400);
  const after = (await store("sites")).sites;
  eq(after.length, 4, "nothing removed"); eq(after[0].enabled, false, "switch unchanged");
  eq(await p.locator(".editor:visible").count(), 0, "editor stays closed");
  // a preset already on the list can't be taken off; adding still works
  await setStore({ sites: [...after, site("tiktok.com")] });
  const p2 = await popup();
  await p2.locator(".chip", { hasText: /^TikTok$/ }).click();
  await waitFor(async () => (await p2.textContent("#error")).includes("Nothing leaves the list"), "preset removal refused");
  await p2.locator(".chip", { hasText: /^Reddit$/ }).click();
  await waitFor(async () => (await store("sites")).sites.length === 6, "adding during a session works");
  // the sites really are blocked, and the blocked page explains and still offers the wheel
  const t = await ctx.newPage();
  await loads(t, "http://passy.test/", "a running wheel pass survives the session");
  for (const d of ["paused.test", "offday.test", "limited.test"]) {
    await visit(t, `http://${d}/`);
    await waitFor(() => isBlockedPage(t, d), `${d} blocked`);
    await t.waitForLoadState("load"); await sleep(200);
  }
  await waitFor(async () => /^(25:00|24:\d\d) left to focus$/.test(await t.textContent("#headline")), "blocked page note");
  ok(await t.locator("#wheel-open").isVisible(), "wheel offered during a session");
  ok(await t.locator("#focus-exit").isVisible(), "end-early button on the blocked page");
  await loads(t, "http://fine.test/", "sites off the list still load");
});

await test("focus: when the session ends the blocks lift, the list unlocks and the blocked page says so", async () => {
  await setStore({ sites: [site("paused.test", { enabled: false }), site("always.test")], focus: { until: Date.now() + 5000, mode: "list" } });
  await waitFor(async () => (await rules()).length === 2, "both blocked");
  const p = await popup();
  const t = await ctx.newPage(), t2 = await ctx.newPage();
  await visit(t, "http://paused.test/deep/page?x=1"); await waitFor(() => isBlockedPage(t, "paused.test"), "blocked");
  await visit(t2, "http://always.test/"); await waitFor(() => isBlockedPage(t2, "always.test"), "blocked");
  await waitFor(async () => (await rules()).join() === "||always.test^", "only the always-blocked site stays", 12000);
  eq((await store("focus")).focus, undefined, "finished session forgotten");
  await waitFor(async () => (await p.textContent("#focus-btn")) === "🎯 Focus", "button back to normal");
  eq(await p.locator(".item .pill").allTextContents(), ["Paused", "Blocked"], "pills after the session");
  ok(!(await p.locator("#list").getAttribute("class")).includes("locked"), "list unlocked");
  await waitFor(async () => t.url() === "http://paused.test/deep/page?x=1" && (await t.title()) === "OK paused.test", "the tab goes back to where it was by itself");
  await waitFor(async () => !(await t2.textContent("#headline")).includes("focus"), "still-blocked site shows no focus note");
  ok(await t2.locator("#wheel-open").isVisible(), "wheel is back for the still-blocked site");
  await loads(t, "http://paused.test/", "site opens again");
});

await test("focus: ending early takes a 60-second wait and can be called off", async () => {
  const until = Date.now() + 25 * 60000;
  await setStore({ sites: [site("always.test"), site("paused.test", { enabled: false })], focus: { until, mode: "list" } });
  await waitFor(async () => (await rules()).length === 2, "both blocked");
  const p = await popup();
  const t = await ctx.newPage();
  await visit(t, "http://paused.test/"); await waitFor(() => isBlockedPage(t, "paused.test"), "blocked");
  await waitFor(async () => (await t.textContent("#focus-exit")) === "End session early" && await t.locator("#focus-exit").isVisible(), "blocked page has the exit button");
  eq(await p.textContent("#focus-exit"), "End session early", "exit link");
  ok(await p.locator("#exit-note").isHidden(), "no exit note yet");
  await p.click("#focus-exit");
  let { focus } = await store("focus");
  ok(Math.abs(focus.exitAt - Date.now() - 60000) < 3000 && focus.until === until, `exit set 60 s ahead (${focus.exitAt - Date.now()})`);
  await waitFor(async () => /^Ending in 00:5\d\. Changed your mind\?$/.test(await p.textContent("#exit-note")), "exit countdown");
  eq(await p.textContent("#focus-exit"), "Keep focusing", "link flips");
  eq((await rules()).length, 2, "still blocked while waiting");
  await waitFor(async () => (await t.textContent("#focus-exit")) === "Keep focusing" && /^Ending in (1:00|0:\d\d)$/.test(await t.textContent("#headline")), "blocked page shows the countdown too");
  await p.click("#focus-exit");
  ({ focus } = await store("focus"));
  ok(focus.exitAt === undefined && focus.until === until, "called off, session unchanged");
  ok(await p.locator("#exit-note").isHidden(), "exit note gone");
  // the same button on the blocked page
  await waitFor(async () => (await t.textContent("#focus-exit")) === "End session early", "blocked page back to normal");
  await t.click("#focus-exit");
  await waitFor(async () => (await store("focus")).focus.exitAt > Date.now(), "exit requested from the blocked page");
  await waitFor(async () => (await p.textContent("#focus-exit")) === "Keep focusing", "popup follows");
  await t.click("#focus-exit");
  await waitFor(async () => (await store("focus")).focus.exitAt === undefined, "called off from the blocked page");
  // Don't wait the full minute: put the exit a few seconds ahead.
  await setStore({ sites: [site("always.test"), site("paused.test", { enabled: false })], focus: { until, mode: "list", exitAt: Date.now() + 4000 } });
  await waitFor(async () => (await rules()).join() === "||always.test^", "session over after the wait", 12000);
  eq((await store("focus")).focus, undefined, "ended session forgotten");
  await waitFor(async () => (await p.textContent("#focus-btn")) === "🎯 Focus", "button back to normal");
  await waitFor(async () => (await t.title()) === "OK paused.test", "the tab goes back by itself");
});

await test("focus: a wheel win during a session opens that one site", async () => {
  for (const mode of ["all", "list"]) {
    await setStore({ sites: [site("lucky.test"), site("other.test")], passes: {}, spins: {}, focus: { until: Date.now() + 25 * 60000, mode } });
    await waitFor(async () => (await rules()).includes(mode === "all" ? "|http" : "||other.test^"), `${mode}: session rules`);
    const p = await openBlocked("lucky.test");
    await waitFor(async () => (await p.textContent("#headline")).includes("left to focus"), `${mode}: focus note`);
    await spin(p, 0);
    await waitFor(() => p.url() === `http://lucky.test:${PORT}/`, `${mode}: tab sent to the site after the win`, 30000);
    eq(await p.title(), `OK lucky.test:${PORT}`, `${mode}: site loaded`);
    ok((await store("passes")).passes["lucky.test"] > Date.now(), `${mode}: pass stored`);
    await visit(p, "http://other.test/"); await waitFor(() => isBlockedPage(p, "other.test"), `${mode}: the rest stays blocked`);
    await p.close();
  }
});

await test("focus: block everything stops every site except the allowed ones", async () => {
  await setStore({ sites: [site("always.test"), site("partly.test", { path: "/feed" })], focusAllow: ["ok.test", "always.test", "partly.test"], focusPrefs: { minutes: 25, mode: "all" } });
  const p = await popup();
  await p.click("#focus-btn");
  eq(await p.textContent("#focus-start"), "Start 25-minute focus", "ready");
  await p.click("#focus-start");
  const what = await p.textContent("#confirm-what");
  ok(what.startsWith("Every website will be blocked until") && what.endsWith("except: ok.test, always.test, partly.test."), `confirm names the allowed sites (${what})`);
  await p.click("#confirm-go");
  await waitFor(async () => (await rules()).join() === "|http,||always.test^,||always.test^,||ok.test^,||partly.test/feed^,||partly.test^", "rules: block all, allow three, block the list");
  eq(await p.textContent("#summary"), "Focus session: everything is blocked", "summary");
  ok((await p.textContent("#focus-what")).includes("Everything is blocked until"), "running text");
  ok(await p.locator("#focus-setup").isHidden(), "allowed sites can't be edited during a session");
  const t = await ctx.newPage();
  await loads(t, "http://ok.test/page", "allowed site loads");
  await loads(t, "http://docs.ok.test/", "its subdomain loads");
  await loads(t, "http://partly.test/home", "allowed site with a blocked part: the rest loads");
  for (const [u, name] of [["http://random.test/x", "random.test"], ["http://www.news.test/", "news.test"], ["http://notok.test/", "notok.test"], ["http://always.test/", "always.test"], ["http://partly.test/feed/1", "partly.test/feed"]]) {
    let err = ""; try { await t.goto(u, { waitUntil: "domcontentloaded" }); } catch (e) { err = e.message; }
    ok(err.includes("ERR_BLOCKED_BY_CLIENT"), `${u} stopped by the rules (got: ${err.split("\n")[0]})`);
    await waitFor(() => isBlockedPage(t, name), `${u} -> blocked page for ${name}`);
    await t.waitForLoadState("load"); await sleep(200);
  }
  await visit(t, "http://random.test/");
  await waitFor(() => isBlockedPage(t, "random.test"), "blocked page"); await t.waitForLoadState("load");
  await waitFor(async () => (await t.textContent("#headline")).includes("left to focus"), "note on the blocked page");
  ok(await t.locator("#wheel-open").isVisible(), "wheel offered");
  // a wheel pass opens that one site, and nothing else
  await api(() => chrome.storage.local.set({ passes: { "random.test": Date.now() + 120000 } }));
  await waitFor(async () => (await rules()).join() === "|http,||always.test^,||always.test^,||ok.test^,||partly.test/feed^,||partly.test^,||random.test^", "pass adds an allow rule");
  await loads(t, "http://random.test/x", "site with a pass loads");
  await visit(t, "http://news.test/"); await waitFor(() => isBlockedPage(t, "news.test"), "other sites stay blocked");
  await api(() => chrome.storage.local.set({ passes: {} }));
  await visit(t, "http://random.test/"); await waitFor(() => isBlockedPage(t, "random.test"), "blocked again without the pass"); await t.waitForLoadState("load");
  const ep = await popup(); // the extension's own pages keep working
  ok(await ep.locator("#focus-running").isVisible(), "popup still opens");
  // a tab that was already open on a site that isn't allowed gets kicked when a session starts
  await api(() => chrome.storage.local.remove("focus"));
  await waitFor(async () => (await rules()).join() === "||always.test^,||partly.test/feed^", "back to the normal rules");
  await loads(t, "http://random.test/", "site loads after the session");
  await setStore({ focus: { until: Date.now() + 60000, mode: "all" } });
  await waitFor(() => isBlockedPage(t, "random.test"), "open tab kicked when a session starts");
});

// ---------------------------------------------------------------- daily limit
await test("limit: the editor sets a daily limit, one mode at a time", async () => {
  await setStore({ sites: [site("youtube.com")] });
  const p = await popup();
  await p.locator(".item .toggle-edit").click();
  ok(await p.locator(".item .sched-fields").isHidden() && await p.locator(".item .limit-fields").isHidden(), "Always shows no extra fields");
  await p.locator(".item .seg button[data-mode=limit]").click();
  await waitFor(async () => (await store("sites")).sites[0].limit === 30, "default 30 minutes");
  eq((await store("sites")).sites[0].schedule, null, "no schedule");
  eq(await p.locator(".item .sched").textContent(), "30 of 30 min left today", "label");
  eq(await p.locator(".item .pill").textContent(), "Open", "pill");
  eq(await p.textContent("#summary"), "0 of 1 site blocked right now", "summary");
  await waitFor(async () => (await rules()).length === 0, "not blocked while minutes are left");
  ok(await p.locator(".item .limit-fields").isVisible() && await p.locator(".item .sched-fields").isHidden(), "limit fields only");
  await p.locator(".item .limit-row button[data-limit='15']").click();
  await waitFor(async () => (await store("sites")).sites[0].limit === 15, "15 minutes");
  await p.locator(".item .limit-min").fill("45"); await p.locator(".item .limit-min").dispatchEvent("change");
  await waitFor(async () => (await store("sites")).sites[0].limit === 45, "custom 45 minutes");
  eq(await p.locator(".item .sched").textContent(), "45 of 45 min left today", "label after change");
  await p.locator(".item .limit-min").fill("0"); await p.locator(".item .limit-min").dispatchEvent("change");
  await sleep(300);
  eq((await store("sites")).sites[0].limit, 45, "zero is ignored");
  await p.locator(".item .seg button[data-mode=schedule]").click();
  await waitFor(async () => { const x = (await store("sites")).sites[0]; return x.schedule && x.limit === undefined; }, "schedule replaces the limit");
  await p.locator(".item .seg button[data-mode=limit]").click();
  await waitFor(async () => { const x = (await store("sites")).sites[0]; return x.schedule === null && x.limit === 30; }, "limit replaces the schedule");
  await p.locator(".item .seg button[data-mode=always]").click();
  await waitFor(async () => { const x = (await store("sites")).sites[0]; return x.schedule === null && x.limit === undefined; }, "always clears both");
  await waitFor(async () => (await rules()).join() === "||youtube.com^", "blocked again");
});

await test("limit: time counts only while the site is the tab in front", async () => {
  await setStore({ sites: [site("lim.test", { limit: 30 })] });
  const used = async () => ((await store("usage")).usage?.secs || {})["lim.test"] || 0;
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(b, "http://fine.test/", "other site loads");
  await loads(a, "http://lim.test/", "limited site loads");
  await b.bringToFront(); await sleep(400);
  const u0 = await used();
  await sleep(3000);                        // limited site is open but hidden behind another tab
  await a.bringToFront(); await sleep(400);
  const u1 = await used();
  ok(u1 - u0 < 0.5, `hidden tab is not counted (added ${(u1 - u0).toFixed(1)} s)`);
  await sleep(3000);                        // now it is the tab in front
  await b.bringToFront(); await sleep(400);
  const u2 = await used();
  console.log(`      hidden 3 s: +${(u1 - u0).toFixed(1)} s, in front ~3.4 s: +${(u2 - u1).toFixed(1)} s`);
  ok(u2 - u1 > 2.8 && u2 - u1 < 4.5, `front tab is counted (added ${(u2 - u1).toFixed(1)} s)`);
  await a.bringToFront(); await sleep(300);
  await a.goto("http://fine.test/x");       // leaving the site in the same tab stops the count
  await sleep(2500);
  const u3 = await used(); await b.bringToFront(); await sleep(400);
  ok((await used()) - u3 < 0.5, "time on another site in the same tab is not counted");
  eq((await store("usage")).usage.key, todayKey(), "counted under today's date");
  eq(await rules(), [], "still open");
});

await test("limit: when the minutes run out the site is blocked on the spot, until midnight", async () => {
  await setStore({ sites: [site("lim.test", { limit: 1 })], usage: { key: todayKey(), secs: { "lim.test": 54 } } });
  await sleep(400);
  eq(await rules(), [], "open with 6 seconds left");
  const p = await popup();
  eq(await p.locator(".item .sched").textContent(), "1 of 1 min left today", "label");
  const t = await ctx.newPage();
  await loads(t, "http://lim.test/", "site loads");
  const t0 = Date.now();
  await waitFor(() => isBlockedPage(t, "lim.test"), "kicked when the limit runs out", 20000);
  const took = (Date.now() - t0) / 1000;
  console.log(`      blocked ${took.toFixed(1)} s after opening with 6 s left`);
  ok(took > 4.5 && took < 9, `blocked after about 6 s (took ${took.toFixed(1)} s)`);
  eq(await rules(), ["||lim.test^"], "rule on");
  ok(((await store("usage")).usage.secs["lim.test"]) >= 60, "full minute recorded");
  await t.waitForLoadState("load");
  await waitFor(async () => (await t.textContent("#headline")) === "Daily limit reached" && (await t.textContent("#status")).includes("1 of 1 min used"), "blocked page explains the limit");
  ok(await t.locator("#wheel-open").isVisible(), "wheel still offered");
  await waitFor(async () => (await p.locator(".item .sched").textContent()) === "1 min used up, back tomorrow", "popup label updates live");
  eq(await p.locator(".item .pill").textContent(), "Blocked", "pill");
  // a wheel pass opens it for 5 minutes; a new day gives fresh minutes
  await setStore({ passes: { "lim.test": Date.now() + 60000 } });
  await waitFor(async () => (await rules()).length === 0, "pass lifts the block");
  await setStore({ passes: {} });
  await waitFor(async () => (await rules()).length === 1, "blocked again without the pass");
  await setStore({ usage: { key: "2000-01-01", secs: { "lim.test": 9999 } }, sites: [site("lim.test", { limit: 2 })] });
  await waitFor(async () => (await rules()).length === 0, "yesterday's minutes don't count");
});

await test("limit: works for one part of a site, and a paused limit doesn't count", async () => {
  await setStore({ sites: [site("vid.test", { path: "/shorts", limit: 30 }), site("off.test", { limit: 30, enabled: false })] });
  const secs = async () => (await store("usage")).usage?.secs || {};
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(a, "http://vid.test/watch", "site loads");
  await a.bringToFront(); await sleep(2000);
  await a.goto("http://vid.test/shorts/abc"); await sleep(2500);
  await a.goto("http://off.test/"); await sleep(2000);
  await b.bringToFront(); await sleep(400);
  const s = await secs();
  console.log(`      counted: ${JSON.stringify(s)}`);
  ok(s["vid.test/shorts"] > 2 && s["vid.test/shorts"] < 3.6, `only the time on the part counts (${s["vid.test/shorts"]} s)`);
  eq(s["off.test"], undefined, "paused limit not counted");
});

// ---------------------------------------------------------------- rating request
await test("rate: asked once after three days and once Busted has helped, answer is remembered", async () => {
  const DAY = 24 * 3600 * 1000;
  const shown = () => ctl.evaluate(() => !document.querySelector("#rate").hidden);
  await setStore({ sites: [site("a.test")] });
  await ctl.reload();
  ok(!(await shown()), "not asked on day one");
  ok((await store("rate")).rate.since > Date.now() - 60000, "first open is remembered");

  await setStore({ rate: { since: Date.now() - 4 * DAY } });
  await ctl.reload();
  ok(!(await shown()), "not asked before Busted has helped");
  await setStore({ helpedBlocks: 5, sites: [] });
  await ctl.reload();
  ok(!(await shown()), "not asked with an empty list");
  await setStore({ sites: [site("a.test")], focus: { until: Date.now() + 60000, mode: "list" } });
  await ctl.reload();
  ok(!(await shown()), "not asked during a focus session");
  await api(() => chrome.storage.local.remove("focus"));
  await ctl.reload();
  await waitFor(shown, "asked after three days, once it has helped");
  eq(await ctl.textContent("#rate p"), "Hoot has been judging you for days. Your turn. Leave an honest review, good or bad.", "the question");
  eq(await ctl.locator("#rate button").allTextContents(), ["Review Busted", "No thanks"], "the same two buttons for everyone");

  await ctl.click("#rate-no");
  ok(!(await shown()), "hidden after No thanks");
  eq((await store("rate")).rate.answer, "no", "answer saved");
  await ctl.reload();
  ok(!(await shown()), "stays hidden");

  await setStore({ rate: { since: Date.now() - 4 * DAY } });
  await ctl.reload();
  await ctl.click("#rate-go");
  // The test browser cannot reach the real store, so check the address the new tab was sent to.
  const want = `https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg/reviews`;
  await waitFor(() => api((u) => chrome.tabs.query({}).then((ts) => ts.some((t) => (t.pendingUrl || t.url) === u)), want), "a tab opened on the reviews page");
  eq((await store("rate")).rate.answer, "yes", "answer saved");
  await ctl.bringToFront();
  ok(!(await shown()), "hidden after Review");
});

await test("rate: blocked visits are counted up to 5, without the sites", async () => {
  await setStore({ sites: [site("blockme.test")] });
  await waitFor(async () => (await rules()).length === 1, "rule");
  for (let n = 1; n <= 6; n++) {
    const p = await openBlocked("blockme.test");
    await waitFor(async () => (await store("helpedBlocks")).helpedBlocks === Math.min(n, 5), `visit ${n} counted`);
    await waitFor(async () => (await store("stats")).stats?.[todayKey()]?.["blockme.test"] === n, `try ${n} saved`);
    await p.close();
  }
  eq((await store("helpedBlocks")).helpedBlocks, 5, "a number that stops at 5");
});

await test("rate: a focus session counts only when it runs to its end", async () => {
  await setStore({ sites: [site("a.test")], focus: { until: Date.now() + 25 * 60000, mode: "list", exitAt: Date.now() + 1500 } });
  await waitFor(async () => !(await store("focus")).focus, "the early end is over", 12000);
  eq((await store("helpedFocus")).helpedFocus, undefined, "ended early: not counted");
  await setStore({ focus: { until: Date.now() + 1500, mode: "list" } });
  await waitFor(async () => !(await store("focus")).focus, "the session is over", 12000);
  eq((await store("helpedFocus")).helpedFocus, true, "ran to its end: counted");
});

// ---------------------------------------------------------------- away from the computer
await test("idle: no time is counted while nobody is at the computer", async () => {
  await setStore({ sites: [site("lim.test", { limit: 30 })], insights: { on: true, since: Date.now() } });
  const used = async () => ((await store("usage")).usage?.secs || {})["lim.test"] || 0;
  const seen = async () => ((await store("act:" + todayKey()))["act:" + todayKey()]?.s || {})["lim.test"] || 0;
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(b, "http://fine.test/", "other site loads");
  await loads(a, "http://lim.test/", "limited site loads");
  await b.bringToFront(); await sleep(400);

  await setIdleState("idle");
  await a.bringToFront(); await sleep(2500);
  eq(await api(() => chrome.alarms.get("limit-end").then((x) => !!x)), false, "no wake-up is set for a limit that isn't counting");
  await b.bringToFront(); await sleep(400);
  const u1 = await used(), s1 = await seen();
  ok(u1 < 0.6 && s1 < 0.6, `idle and silent: nothing counted (limit ${u1} s, insights ${s1} s)`);

  await setIdleState("locked");
  await a.bringToFront(); await sleep(2000);
  await b.bringToFront(); await sleep(400);
  ok((await used()) - u1 < 0.6, "locked screen: nothing counted");

  await setIdleState("active");
  await a.bringToFront(); await sleep(400);     // the first step after coming back is not counted
  await b.bringToFront(); await sleep(400);
  const u2 = await used(), s2 = await seen();
  await a.bringToFront(); await sleep(2500);
  await b.bringToFront(); await sleep(400);
  const du = (await used()) - u2, ds = (await seen()) - s2;
  console.log(`      back at the computer ~2.9 s: limit +${du.toFixed(1)} s, insights +${ds.toFixed(1)} s`);
  ok(du > 2.2 && du < 4 && ds > 2.2 && ds < 4, "counted again once someone is back");
});

// ---------------------------------------------------------------- insights
const txt = (p, sel) => p.textContent(sel).then((t) => t.trim());
const actToday = async () => { const k = "act:" + todayKey(); return (await store(k))[k] || null; };
const actKeys = () => api(() => chrome.storage.local.get(null).then((all) => Object.keys(all).filter((k) => k.startsWith("act:")).sort()));

await test("insights: nothing is recorded until it is turned on", async () => {
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(a, "http://youtube.com/", "site loads");
  await loads(b, "http://fine.test/", "other site loads");
  await a.bringToFront(); await sleep(1500);
  await b.bringToFront(); await sleep(400);
  eq(await actKeys(), [], "no activity records");
});

await test("insights: time in the front tab is recorded per site, with opens and the hour", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(b, "http://fine.test/", "other site loads");
  await loads(a, "http://m.youtube.com/watch?v=1", "site loads");
  await b.bringToFront(); await sleep(400);
  const y0 = ((await actToday())?.s || {})["youtube.com"] || 0;
  await a.bringToFront(); await sleep(3000);
  await b.bringToFront(); await sleep(400);
  const day = await actToday();
  const added = (day.s["youtube.com"] || 0) - y0;
  console.log(`      in front ~3.4 s: +${added.toFixed(1)} s`);
  ok(added > 2.8 && added < 4.5, `front tab is counted under the site name (added ${added.toFixed(1)} s)`);
  ok(!Object.keys(day.s).some((k) => k.includes("/") || k.includes("m.youtube")), `only site names are kept: ${Object.keys(day.s)}`);
  ok(day.v["youtube.com"] >= 1, "an open is counted");
  const hour = day.h[new Date().getHours()];
  ok(hour && hour[1] >= added - 0.5, `the hour holds the time as distraction: ${JSON.stringify(day.h)}`);
  ok(day.s["fine.test"] === undefined || day.s["fine.test"] < 5, "the other site has its own entry");
});

await test("insights: visits of a few seconds are all counted, without waiting for the one-minute check", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const t0 = Date.now();
  const a = await ctx.newPage();
  // Three sites in the same tab, then a fourth in another tab, 2 seconds each.
  for (const name of ["one", "two", "three"]) { await loads(a, `http://${name}.test/`, `${name} loads`); await sleep(2000); }
  const b = await ctx.newPage();
  await loads(b, "http://four.test/", "four loads"); await sleep(2000);
  await ctl.bringToFront(); await sleep(500);
  ok(Date.now() - t0 < 25000, "the whole test takes less than half a minute");
  const day = await actToday();
  console.log(`      counted: ${JSON.stringify(day.s)}, opens: ${JSON.stringify(day.v)}`);
  for (const name of ["one", "two", "three", "four"]) {
    const secs = day.s[`${name}.test`] || 0;
    ok(secs > 1.5 && secs < 3.5, `${name}.test: about 2 s (got ${secs})`);
    eq(day.v[`${name}.test`], 1, `${name}.test opens`);
  }
});

await test("insights: the minutes a site was in front are kept as time ranges", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(b, "http://fine.test/", "other site loads");
  await loads(a, "http://youtube.com/", "site loads");
  await a.bringToFront(); await sleep(2000);
  await b.bringToFront(); await sleep(400);
  const spans = (await actToday())?.t?.["youtube.com"];
  const n = new Date(), m = n.getHours() * 60 + n.getMinutes();
  ok(Array.isArray(spans) && spans.length >= 1, `ranges are kept: ${JSON.stringify(spans)}`);
  const [from, to] = spans[spans.length - 1];
  ok(from <= m && to >= m && to - from <= 3, `the range covers this minute (${m}): ${JSON.stringify(spans)}`);
});

await test("insights: turning it off stops the recording, and old days are dropped", async () => {
  await setStore({ insights: { on: true, since: Date.now() }, "act:2020-01-01": { s: { "old.test": 99 } } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(a, "http://reddit.com/", "site loads");
  await loads(b, "http://fine.test/", "other site loads");
  await a.bringToFront(); await sleep(1200);
  await b.bringToFront(); await sleep(400);
  ok(((await actToday())?.s || {})["reddit.com"] > 0.5, "recorded while on");
  eq((await actKeys()).includes("act:2020-01-01"), false, "a day older than 90 days is removed");
  await setStore({ insights: { on: false } });
  await sleep(300);
  const before = (await actToday()).s["reddit.com"];
  await a.bringToFront(); await sleep(1500);
  await b.bringToFront(); await sleep(400);
  eq((await actToday()).s["reddit.com"], before, "nothing added while off");
});

await test("insights: the toolbar icon shows today's distraction time, colored by Hoot's mood", async () => {
  const badge = () => api(() => chrome.action.getBadgeText({}));
  const color = () => api(() => chrome.action.getBadgeBackgroundColor({}));
  const today = "act:" + todayKey(), hour = new Date().getHours();
  // 95 minutes on distracting sites already today
  await setStore({ insights: { on: true, since: Date.now() }, [today]: { s: { "youtube.com": 5700 }, v: {}, h: { [hour]: [0, 5700, 0] } } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(a, "http://youtube.com/", "site loads");
  await loads(b, "http://fine.test/", "other site loads");
  await a.bringToFront(); await sleep(600);
  await b.bringToFront(); await sleep(400);
  await waitFor(async () => (await badge()) === "1h35", "the icon shows 1h35");
  eq(await color(), [255, 92, 138, 255], "Hoot is annoyed: pink");
  await ctl.reload();
  await sleep(300);
  eq(await badge(), "1h35", "opening the popup leaves it in place");
  ok(await ctl.getAttribute("#ins-hoot", "class").then((c) => /mood-annoyed/.test(c)), "Hoot in the popup is annoyed");
  // marking the site as work takes its time out of the count
  await setStore({ siteKinds: { "youtube.com": "work" } });
  await waitFor(async () => (await badge()) === "0m", "back to 0m once YouTube counts as work");
  eq(await color(), [61, 220, 151, 255], "Hoot is calm: green");
  // turning Insights off removes it
  await setStore({ insights: { on: false, since: Date.now() } });
  await waitFor(async () => (await badge()) === "", "no number while Insights is off");
});

// ---------------------------------------------------------------- dashboard
const dayKeyAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); const p = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
/** Seven days of the same activity: 100 minutes of YouTube from 22:00 to 23:40, 60 minutes of Google Docs from 10:00 to 11:00. */
const seedWeek = () => setStore({
  insights: { on: true, since: Date.now() - 8 * 86400000 },
  ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((n) => ["act:" + dayKeyAgo(n), {
    s: { "youtube.com": 6000, "docs.google.com": 3600 }, v: { "youtube.com": 4, "docs.google.com": 3 }, h: { 22: [0, 3600, 0], 23: [0, 2400, 0], 10: [3600, 0, 0] },
    t: { "youtube.com": [[1320, 1420]], "docs.google.com": [[600, 660]] },
  }])),
});
const dash = async () => { const p = await ctx.newPage(); await p.goto(ext("dashboard/dashboard.html")); await p.waitForSelector("body[data-ready]"); return p; };

await test("dashboard: while insights are off it only offers to turn them on", async () => {
  const p = await dash();
  ok(await p.isVisible("#turn-on"), "turn on button is shown");
  ok(await p.isHidden("#board"), "no numbers are shown");
  await p.click("#turn-on");
  await waitFor(async () => (await store("insights")).insights?.on === true, "insights turned on");
  await waitFor(() => p.isVisible("#board"), "the board appears");
  ok((await txt(p, "#cards")).includes("Not enough data yet"), "says there is no data yet");
});

await test("dashboard: shows the week's totals, the sites and what stands out", async () => {
  await seedWeek();
  const p = await dash();
  eq(await txt(p, "#k-total"), "18h 40m", "total time");
  eq(await txt(p, "#k-work"), "7h", "work time");
  eq(await txt(p, "#k-distraction"), "11h 40m", "distraction time");
  eq(await p.$$eval("#sites .site-row", (rows) => rows.map((r) => r.dataset.site)), ["youtube.com", "docs.google.com"], "sites, biggest first");
  eq(await txt(p, '#sites .site-row[data-site="youtube.com"] .time'), "11h 40m", "time per site");
  eq(await p.$eval('#sites .site-row[data-site="youtube.com"] select.kind', (e) => e.value), "distraction", "kind of a known site");
  ok((await txt(p, '.card[data-id="top"]')).includes("youtube.com"), "names the biggest distraction");
  ok((await txt(p, '.card[data-id="peak"]')).includes("22:00"), "names the drift hours");
  eq(await p.$$eval("#chart .day", (d) => d.length), 7, "one bar per day");
  ok(await p.getAttribute("#hoot", "class").then((c) => /mood-(annoyed|furious)/.test(c)), "Hoot is not happy about 100 minutes of YouTube today");
  await p.click('#range [data-range="1"]');
  eq(await txt(p, "#k-total"), "2h 40m", "today only");
});

await test("dashboard: suggests blocking a site at the hours it is used, and adds the block in one click", async () => {
  await seedWeek();
  const p = await dash();
  const card = '#suggest .sugg[data-site="youtube.com"]';
  ok((await txt(p, card)).includes("22:00"), "names the hours");
  eq(await p.$$eval(`${card} .act`, (b) => b.map((x) => x.textContent.trim())), ["Block 22:00-00:00 every day", "Limit to 60 min a day"], "a first choice and an alternative");
  ok(!(await p.$('#suggest .sugg[data-site="docs.google.com"]')), "no block suggested for a work site");
  await p.click(`${card} .act >> nth=0`);
  await waitFor(async () => (await store("sites")).sites?.length === 1, "site added to the list");
  const [s] = (await store("sites")).sites;
  eq([s.domain, s.enabled, s.schedule?.days, s.schedule?.start, s.schedule?.end, "limit" in s], ["youtube.com", true, [0, 1, 2, 3, 4, 5, 6], "22:00", "00:00", false], "blocked from 22:00 to midnight every day");
  await waitFor(async () => !(await p.$(card)), "the suggestion is gone once the site is on the list");
});

await test("dashboard: every site row has its own block and limit buttons, and shows the rule it has", async () => {
  await seedWeek();
  const p = await dash();
  const row = '#sites .site-row[data-site="youtube.com"]';
  await p.click(`${row} .do-block`);
  await waitFor(async () => (await store("sites")).sites?.length === 1, "blocked from the row");
  eq((await store("sites")).sites[0].schedule, null, "blocked all the time");
  await waitFor(async () => (await txt(p, `${row} .rule`)) === "Blocked", "the row says it is blocked");
  await p.click(`${row} .do-remove`);
  await waitFor(async () => (await store("sites")).sites.length === 0, "removed from the list");
  await waitFor(() => p.isVisible(`${row} .do-limit`), "the buttons are back");
  await p.selectOption(`${row} .do-limit`, "30");
  await waitFor(async () => (await store("sites")).sites?.[0]?.limit === 30, "a 30 minute daily limit");
  await waitFor(async () => (await txt(p, `${row} .rule`)) === "Limit 30 min a day", "the row shows the limit");
});

await test("dashboard: rules cannot be removed from the dashboard during a focus session", async () => {
  await seedWeek();
  await setStore({ sites: [site("youtube.com")], focus: { until: Date.now() + 600000, mode: "list" } });
  const p = await dash();
  const row = '#sites .site-row[data-site="youtube.com"]';
  ok((await txt(p, `${row} .rule`)).includes("Blocked"), "shows the rule");
  ok(!(await p.$(`${row} .do-remove`)), "no remove button while focusing");
});

await test("dashboard: shows when each site is used", async () => {
  await seedWeek();
  const p = await dash();
  const row = '#sites .site-row[data-site="youtube.com"]';
  eq(await txt(p, `${row} .when`), "mostly 22:00-00:00", "the usual hours over the week");
  await p.click('#range [data-range="1"]');
  await waitFor(async () => (await txt(p, `${row} .when`)) === "22:00-23:40", "today's exact range");
});

await test("dashboard: marking a site as work moves its time out of distractions", async () => {
  await seedWeek();
  const p = await dash();
  await p.selectOption('#sites .site-row[data-site="youtube.com"] select.kind', "work");
  await waitFor(async () => (await txt(p, "#k-distraction")) === "0m", "no distraction time left");
  eq(await txt(p, "#k-work"), "18h 40m", "all of it counts as work");
  eq((await store("siteKinds")).siteKinds, { "youtube.com": "work" }, "the choice is saved");
});

const openPage = async (path) => { const p = await ctx.newPage(); await p.goto(ext(path)); await p.waitForSelector("body[data-ready]"); return p; };
await test("settings: the only place to turn Insights off, and it can be turned back on", async () => {
  await seedWeek();
  const d = await dash();
  eq(await d.locator("#pause, #wipe").count(), 0, "no off switch on the Insights page");
  const since = (await store("insights")).insights.since;
  const p = await openPage("settings/settings.html");
  ok(await p.isChecked("#ins-switch"), "shown as on");
  await p.click("#ins-label");
  await waitFor(async () => (await store("insights")).insights.on === false, "turned off");
  eq((await actKeys()).length, 7, "turning it off keeps the data");
  await p.click("#ins-label");
  await waitFor(async () => (await store("insights")).insights.on === true, "turned on again");
  eq((await store("insights")).insights.since, since, "keeps its start date");
});

await test("settings: delete needs two clicks and removes the days and the tries", async () => {
  await seedWeek();
  await setStore({ tries: { [todayKey()]: { "youtube.com": 3 } }, stats: { [todayKey()]: { "youtube.com": 3 } } });
  const p = await openPage("settings/settings.html");
  await p.click("#wipe");
  eq((await actKeys()).length, 7, "one click does not delete");
  await p.click("#wipe");
  await waitFor(async () => (await actKeys()).length === 0 && !(await store("tries")).tries, "everything is gone");
  ok(!(await store("stats")).stats, "today's tried sites are gone too");
});

await test("keyboard: the popup and the Insights page keep your place when they redraw", async () => {
  await setStore({ sites: [site("youtube.com"), site("reddit.com")], insights: { on: true, since: Date.now() - 8 * 86400000 } });
  const p = await ctx.newPage(); await p.goto(ext("popup/popup.html"));
  const at = (page, cls) => page.evaluate((c) => document.activeElement?.classList.contains(c) && document.activeElement.closest("[data-key]")?.dataset.key, cls);
  await p.locator(".item .toggle-edit").nth(1).focus();
  await p.keyboard.press("Enter");
  await waitFor(() => p.locator(".item .editor").nth(1).isVisible(), "editor open");
  eq(await at(p, "toggle-edit"), "reddit.com", "still on the same row's clock button");
  await p.locator(".item .enabled").nth(1).focus();
  await p.keyboard.press("Space");
  await waitFor(async () => (await store("sites")).sites[1].enabled === false, "paused with the keyboard");
  eq(await at(p, "enabled"), "reddit.com", "still on the same row's switch");
  await p.close();
  await seedWeek();
  const d = await openPage("dashboard/dashboard.html");
  await d.locator(".site-row select.kind").first().focus();
  const row = await d.evaluate(() => document.activeElement.closest(".site-row").dataset.site);
  await setStore({ focus: null, siteKinds: { "never-seen.test": "work" } }); // any change that makes the page redraw
  await sleep(700);
  eq(await d.evaluate(() => document.activeElement?.matches("select.kind") && document.activeElement.closest(".site-row")?.dataset.site), row, "Insights: still on the same row's menu");
  await d.close();
});


await test("layout: the Insights page never needs sideways scrolling", async () => {
  await seedWeek();
  const d = await openPage("dashboard/dashboard.html");
  const over = () => d.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  for (const w of [360, 600, 880, 1280]) {
    await d.setViewportSize({ width: w, height: 800 }); await sleep(150);
    ok((await over()) <= 0, `${w}px wide: ${await over()}px too wide`);
  }
  await d.setViewportSize({ width: 360, height: 800 });
  await d.locator("#range [data-range='30']").click(); await sleep(300);
  ok((await over()) <= 0, `30 days at 360px: ${await over()}px too wide`);
  await d.close();
});


await test("block: a blocked site doesn't load inside a frame on another page either", async () => {
  await setStore({ sites: [site("embed.test")] });
  await waitFor(async () => (await rules()).length === 1, "rule");
  const p = await ctx.newPage();
  await loads(p, "http://host.test/", "the page around it loads");
  await p.evaluate((src) => { const f = document.createElement("iframe"); f.src = src; document.body.append(f); }, `http://embed.test:${PORT}/video`);
  await sleep(1500);
  const titles = await Promise.all(p.frames().slice(1).map((f) => f.title().catch(() => "")));
  eq(titles.filter((x) => x.startsWith("OK embed.test")), [], "the frame shows nothing from the blocked site");
  await p.close();
});


await test("settings: opens from the popup, the Insights page and Chrome's own Options link", async () => {
  eq(await api(() => chrome.runtime.getManifest().options_ui), { open_in_tab: true, page: "settings/settings.html" }, "options page");
  const open = () => ctx.pages().filter((x) => x.url().startsWith(ext("settings/settings.html")));
  await ctl.reload();
  await ctl.click("#settings-btn");
  await waitFor(() => open().length === 1, "opened from the popup");
  await open()[0].close();
  const d = await dash();
  await d.click("#settings-link");
  await waitFor(() => open().length === 1, "opened from the Insights page");
  await ctl.bringToFront();
});

await test("rate: Settings always has a review and a feedback button, and the popup doesn't ask again", async () => {
  const since = Date.now() - 4 * 24 * 3600 * 1000;
  await setStore({ sites: [site("a.test")], rate: { since }, helpedBlocks: 5 });
  const opened = (u) => waitFor(() => api((x) => chrome.tabs.query({}).then((ts) => ts.some((t) => (t.pendingUrl || t.url) === x)), u), `opened ${u}`);
  const p = await openPage("settings/settings.html");
  eq([await p.textContent("#review"), await p.textContent("#feedback")], ["Review Busted", "Send feedback"], "both buttons");
  await p.click("#feedback", { timeout: 3000 });
  await opened("https://gotbusted.app/support/");
  eq((await store("rate")).rate, { since }, "feedback doesn't count as an answer");
  await p.bringToFront();
  await p.click("#review");
  await opened(`https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg/reviews`);
  await waitFor(async () => (await store("rate")).rate.answer === "yes", "answer saved");
  eq((await store("rate")).rate.since, since, "the first day is kept");
  await ctl.bringToFront();
  await ctl.reload();
  ok(await ctl.evaluate(() => document.querySelector("#rate").hidden), "the popup doesn't ask");
});

async function blockedWith(state, name = "blockme.test") {
  await setStore(state);
  const p = await ctx.newPage();
  p.setViewportSize({ width: 1280, height: 720 });
  await p.goto(ext(`blocked/blocked.html?site=${encodeURIComponent(name)}`));
  await p.waitForSelector("body[data-ready]");
  return p;
}
await test("blocked page charts: offered while Insights is off, shown after turning it on", async () => {
  const p = await blockedWith({ sites: [site("blockme.test")] });
  ok(await p.isVisible("#offer") && await p.isHidden("#charts"), "only the offer");
  await p.click("#offer-on");
  await waitFor(() => p.isVisible("#charts"), "charts appear");
  ok((await store("insights")).insights.on === true, "Insights is on");
});

await test("blocked page charts: time, tries and hours, by mouse, keyboard and as a table", async () => {
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); const z = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
  const p = await blockedWith({
    sites: [site("blockme.test")], insights: { on: true, since: Date.now() - 30 * 86400000 },
    [`act:${day(1)}`]: { s: { "blockme.test": 3600 }, t: { "blockme.test": [[1260, 1320]] } },
    [`act:${day(9)}`]: { s: { "blockme.test": 5400 } },
    tries: { [day(1)]: { "blockme.test": 4 } },
  });
  eq([await txt(p, "#chart-big"), await txt(p, "#chart-note")], ["1h", "last 7 days, 30m less than the 7 days before"], "time");
  eq(await p.locator(".col").count(), 7, "7 days");
  await p.hover(".col >> nth=5");
  ok((await txt(p, ".tip")).startsWith("1h"), "value on hover");
  await p.focus('[data-tab="time"]'); await p.keyboard.press("ArrowRight");
  eq([await txt(p, "#chart-big"), await txt(p, "#chart-note")], ["1 try", "today, 5 in the last 7 days"], "tries, with this visit counted");
  eq((await store("tries")).tries[todayKey()], { "blockme.test": 1 }, "the try is saved while Insights is on");
  await p.focus(".col >> nth=6"); await p.keyboard.press("ArrowLeft");
  ok((await txt(p, ".tip")).startsWith("4 tries"), "value by keyboard");
  await p.click('[data-tab="hours"]');
  eq([await txt(p, "#chart-big"), await p.locator(".col").count()], ["20:00 to 22:00", 24], "hours");
  await p.click("#chart-numbers");
  eq(await p.locator("#chart-view tr").count(), 24, "table");
  ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), "fits a 1280x720 window without scrolling");
});

await test("blocked page charts: with nothing saved yet, faint outlines and a line of text stand in for the bars", async () => {
  const p = await blockedWith({ sites: [site("blockme.test")], insights: { on: true, since: Date.now() } });
  eq(await txt(p, "#chart-big"), "0m", "no time yet");
  eq([await p.locator(".plot.ghost .col").count(), await p.locator(".plot.ghost button").count()], [7, 0], "seven outlines, none of them a control");
  eq(await txt(p, ".plot.ghost .none"), "Nothing to show yetYour week will show here.", "says why it is empty");
  ok(await p.isHidden("#chart-numbers"), "no table of zeros to switch to");
  await p.click('[data-tab="tries"]');
  eq([await p.locator(".plot.ghost").count(), await p.locator("button.col").count()], [0, 7], "tries has this visit, so it is a real chart");
  ok(await p.isVisible("#chart-numbers"), "and its numbers can be shown");
  await p.click('[data-tab="hours"]');
  eq([await p.locator(".plot.ghost .col").count(), await txt(p, ".plot.ghost .none")], [24, "Your busiest hours will show here."], "hours");
  const frame = await p.evaluate(() => { const c = getComputedStyle(document.querySelector("main")); return [c.borderTopWidth, c.borderInlineStartWidth, parseFloat(c.borderTopLeftRadius) > 0]; });
  eq(frame, ["1px", "1px", true], "the whole view sits in one framed card");
  ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), "fits a 1280x720 window without scrolling");
});

await test("blocked page charts: a blocked part of a site says that time covers the whole site", async () => {
  const p = await blockedWith({ sites: [site("youtube.com", { path: "/shorts" })], insights: { on: true, since: Date.now() } }, "youtube.com/shorts");
  ok((await txt(p, "#chart-note")).startsWith("All of youtube.com"), "labelled");
  await p.click('[data-tab="tries"]');
  ok(!(await txt(p, "#chart-note")).includes("All of"), "tries are for the part itself");
});

await test("blocked page: a schedule says until when, a focus session shows its progress", async () => {
  const p = await blockedWith({ sites: [site("blockme.test", { schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" } })] });
  eq(await p.textContent("#headline"), new Date().getHours() === 23 && new Date().getMinutes() === 59 ? "You blocked this site" : "Blocked until 23:59", "end time");
  ok((await txt(p, "#status")).includes("Every day, 00:00-23:59"), "the schedule");
  await setStore({ focus: { start: Date.now() - 600000, until: Date.now() + 600000, mode: "list" } });
  await waitFor(async () => (await p.textContent("#headline")).includes("left to focus"), "focus headline");
  const w = await p.evaluate(() => parseFloat(document.querySelector("#meter i").style.width));
  ok(w > 49 && w < 52, `half way (${w}%)`);
  ok((await txt(p, "#status")).includes("20 min session"), "length of the session");
});

await test("popup: shows today's time and opens the dashboard", async () => {
  await seedWeek();
  await ctl.reload();
  ok((await txt(ctl, "#ins-today")).includes("1h 40m"), `today's distraction time is shown: ${await txt(ctl, "#ins-today")}`);
  ok(await ctl.isHidden("#ins-on"), "the offer to turn it on is gone once it is on");
  await ctl.click("#ins-open");
  const want = ext("dashboard/dashboard.html");
  await waitFor(() => api((u) => chrome.tabs.query({}).then((ts) => ts.some((t) => (t.pendingUrl || t.url || "").startsWith(u))), want), "a tab opened on the dashboard");
  await ctl.bringToFront();
});

await test("popup: insights can be turned on from the popup", async () => {
  await ctl.reload();
  ok(await ctl.isVisible("#ins-on"), "the offer is shown while off");
  ok(await ctl.isHidden("#ins-open"), "no link to the dashboard before it is on");
  await ctl.click("#ins-on");
  await waitFor(async () => (await store("insights")).insights?.on === true, "turned on");
  await waitFor(() => ctl.isVisible("#ins-open"), "the popup now links to the dashboard");
});

// ---------------------------------------------------------------- backup
const listOf = async () => ((await store("sites")).sites || []).map((x) => x.domain + (x.path || "")).sort();
const backupFile = (sites, extra = {}) => ({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ app: "busted", version: 1, sites, ...extra })) });

await test("backup: saves the list to a file, without any activity, and loads it back", async () => {
  await setStore({ sites: [site("one.test", { limit: 20 }), site("two.test", { path: "/a", enabled: false })], insights: { on: true, since: 5 }, tries: { x: {} }, usage: { key: todayKey(), secs: { "one.test": 99 } } });
  const p = await openPage("settings/settings.html");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#backup-save")]);
  ok(/^busted-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  const text = fs.readFileSync(await dl.path(), "utf8");
  ok(!/tries|usage|insights/.test(text), "no activity in the file");
  await setStore({ sites: [site("three.test")] });
  await p.setInputFiles("#backup-file", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await waitFor(async () => (await txt(p, "#backup-msg")) === "Replace your list? Sites on it now: 1. Sites in this file: 2.", "asks first");
  eq(await listOf(), ["three.test"], "nothing changed yet");
  await p.click("#backup-go");
  await waitFor(async () => (await listOf()).join() === "one.test,two.test/a", "list replaced");
  const got = await store(["sites", "insights", "usage"]);
  eq([got.sites[0].limit, got.sites[1].enabled], [20, false], "rules came back");
  eq([got.insights.since, got.usage.secs["one.test"]], [5, 99], "Insights and used minutes untouched");
});

await test("backup: a wrong file or a changed mind changes nothing", async () => {
  await setStore({ sites: [site("keep.test")] });
  const p = await openPage("settings/settings.html");
  await p.setInputFiles("#backup-file", { name: "x.json", mimeType: "application/json", buffer: Buffer.from("hello") });
  await waitFor(async () => (await txt(p, "#backup-msg")) === "This isn't a Busted backup file.", "clear message");
  ok(await p.isHidden("#backup-go"), "nothing to confirm");
  await p.setInputFiles("#backup-file", backupFile([{ domain: "new.test" }]));
  await waitFor(() => p.isVisible("#backup-no"), "asks first");
  await p.click("#backup-no");
  eq(await listOf(), ["keep.test"], "kept");
});

await test("backup: can't be loaded while the lock is on or during a focus session, even if it was opened before", async () => {
  await setStore({ sites: [site("keep.test")] });
  const p = await openPage("settings/settings.html");
  for (const block of [{ lock: { mode: "wait", minutes: 1 } }, { focus: { start: Date.now(), until: Date.now() + 600000, mode: "list" } }]) {
    await api(() => chrome.storage.local.remove(["lock", "focus"]));
    await waitFor(() => p.isEnabled("#backup-load"), "allowed at first");
    await p.setInputFiles("#backup-file", backupFile([]));
    await waitFor(() => p.isVisible("#backup-go"), "asks first");
    await setStore(block);
    await waitFor(() => p.isDisabled("#backup-load"), "the button turns off");
    await p.evaluate(() => document.getElementById("backup-go").click());
    await sleep(300);
    eq(await listOf(), ["keep.test"], `kept with ${Object.keys(block)[0]}`);
  }
});

// ---------------------------------------------------------------- lock
const WAIT = { mode: "wait", minutes: 1 };
await test("lock: while on, nothing on the list can be paused, removed or edited, but sites can be added and resumed", async () => {
  await setStore({ sites: [site("youtube.com"), site("off.test", { enabled: false })], lock: WAIT });
  const p = await popup();
  ok((await txt(p, "#lock-bar")).includes("locked"), "says so");
  // Click through the page's own handlers, as if the disabled look could be got around.
  const poke = (sel) => p.evaluate((x) => document.querySelector(x)?.click(), sel);
  await poke(".item .enabled");
  await poke(".item .remove");
  await poke(".item .toggle-edit");
  await poke('.item .seg button[data-mode="limit"]');
  await p.locator(".chip.sel", { hasText: "YouTube" }).first().click();
  await sleep(400);
  const sites = (await store("sites")).sites;
  eq(sites.map((x) => [x.domain, x.enabled, x.limit, x.schedule]), [["youtube.com", true, undefined, null], ["off.test", false, undefined, null]], "nothing changed");
  ok((await txt(p, "#error")).includes("locked"), "the chip explains why");
  await p.locator(".item .switch").nth(1).click();
  await waitFor(async () => (await store("sites")).sites[1].enabled, "a paused site can be resumed");
  await p.fill("#domain", "new.test"); await p.keyboard.press("Enter");
  await waitFor(async () => (await listOf()).includes("new.test"), "a site can be added");
});

await test("lock: the wait can be called off, opens for a few minutes, and can be closed early", async () => {
  await setStore({ sites: [site("a.test")], lock: WAIT });
  const p = await popup();
  eq(await txt(p, "#lock-bar button"), "Unlock (1 min wait)", "button");
  await p.click("#lock-bar button");
  await waitFor(async () => /^Unlocks in (1:00|0:5\d)/.test(await txt(p, "#lock-bar")), "countdown");
  await p.evaluate(() => document.querySelector(".item .remove").click());
  eq(await listOf(), ["a.test"], "still locked while waiting");
  await p.click("#lock-bar button");
  await waitFor(async () => (await store("lock")).lock.openFrom === undefined, "called off");
  await setStore({ lock: { ...WAIT, openFrom: Date.now() + 1200 } });
  await waitFor(async () => /^Unlocked for (5:00|4:5\d)/.test(await txt(p, "#lock-bar")), "opens by itself");
  await p.locator(".item .switch").click();
  await waitFor(async () => !(await store("sites")).sites[0].enabled, "can be paused now");
  await p.click("#lock-bar button");
  await waitFor(async () => (await txt(p, "#lock-bar")).includes("locked"), "locked again at once");
});

await test("lock: the code has to be typed by hand, and a wrong one doesn't open it", async () => {
  await setStore({ sites: [site("a.test")], lock: { mode: "code" } });
  const p = await popup();
  await p.click("#lock-bar button");
  const code = await txt(p, "#lock-bar .lock-code");
  ok(/^(.{4}-){5}.{4}$/.test(code), code);
  eq(await p.evaluate(() => { const i = document.querySelector(".lock-input"); return i.dispatchEvent(new ClipboardEvent("paste", { cancelable: true, bubbles: true })); }), false, "pasting is blocked");
  eq(await p.evaluate(() => getComputedStyle(document.querySelector(".lock-code")).userSelect), "none", "can't be selected");
  await p.fill(".lock-input", "WRONG"); await p.keyboard.press("Enter");
  await waitFor(async () => (await txt(p, "#lock-bar")).includes("doesn't match"), "says it's wrong");
  ok(!(await store("lock")).lock.openFrom, "still locked");
  await sleep(1300);
  eq(await txt(p, "#lock-bar .lock-code"), code, "the code stays the same while typing");
  await p.fill(".lock-input", code.toLowerCase().replaceAll("-", " ")); await p.keyboard.press("Enter");
  await waitFor(async () => (await txt(p, "#lock-bar")).startsWith("Unlocked for"), "opens");
});

await test("lock: turned on in Settings, and can't be turned off or changed there while it is locked", async () => {
  const p = await openPage("settings/settings.html");
  ok(await p.isHidden("#lock-minutes"), "off at first");
  await p.selectOption("#lock-mode", "wait");
  await waitFor(async () => (await store("lock")).lock?.mode === "wait", "on");
  eq((await store("lock")).lock.minutes, 5, "5 minutes by default");
  await waitFor(() => p.isDisabled("#lock-mode"), "locked at once");
  ok(await p.isDisabled("#lock-minutes"), "the wait too");
  await p.evaluate(() => { const x = document.getElementById("lock-mode"); x.disabled = false; x.value = "off"; x.dispatchEvent(new Event("change")); });
  await sleep(300);
  eq((await store("lock")).lock.mode, "wait", "still on");
  await setStore({ lock: { mode: "wait", minutes: 5, openFrom: Date.now() - 1000 } });
  await waitFor(() => p.isEnabled("#lock-mode"), "can be changed once open");
  await p.selectOption("#lock-mode", "off");
  await waitFor(async () => !(await store("lock")).lock, "off");
});

await test("lock: the Insights page can't remove a block either, even from a button that was already there", async () => {
  await seedWeek();
  await setStore({ sites: [site("youtube.com")] });
  const p = await dash();
  const row = p.locator('.site-row[data-site="youtube.com"]');
  await waitFor(() => row.locator(".do-remove").isVisible(), "can be removed without the lock");
  const old = await row.locator(".do-remove").elementHandle();
  await setStore({ lock: WAIT });
  await waitFor(async () => (await row.locator(".do-remove").count()) === 0, "no Remove button with the lock on");
  ok((await row.textContent()).includes("locked"), "says it is locked");
  await old.evaluate((b) => b.click());   // the old button, clicked anyway
  await sleep(300);
  eq(await listOf(), ["youtube.com"], "still blocked");
  const other = p.locator(".site-row .do-block").first();
  const added = await other.evaluate((b) => b.closest(".site-row").dataset.site);
  await other.click();
  await waitFor(async () => (await listOf()).includes(added), "another site can still be blocked");
});

// ---------------------------------------------------------------- hours
await test("hours: a schedule can have several windows", async () => {
  await setStore({ sites: [site("a.test", { schedule: { days: [1, 2, 3, 4, 5], start: "09:00", end: "12:00" } })] });
  const p = await popup();
  const sch = async () => (await store("sites")).sites[0].schedule;
  await p.locator(".item .toggle-edit").click();
  await p.locator(".item .add-window").click();
  await waitFor(async () => (await sch()).more?.length === 1, "added");
  eq((await sch()).more.map((w) => [w.start, w.end]), [["13:00", "15:00"]], "starts an hour after the last one");
  await p.locator(".item .more-start").fill("14:00"); await p.locator(".item .more-start").dispatchEvent("change");
  await waitFor(async () => (await sch()).more[0].start === "14:00", "changed");
  eq(await p.locator(".item .sched").textContent(), "Weekdays, 09:00-12:00, 14:00-15:00", "label");
  for (let i = 0; i < 8 && await p.locator(".item .add-window").isVisible(); i++) { await p.locator(".item .add-window").click(); await sleep(120); }
  eq((await sch()).more.length, 5, "6 windows at most");
  for (let n = 4; n >= 0; n--) { await p.locator(".item .more-remove").first().click(); await waitFor(async () => ((await sch()).more?.length || 0) === n, `${n} left`); }
  eq([(await sch()).start, (await sch()).end], ["09:00", "12:00"], "the first window stays");
});

const nowPlus = (min) => { const d = new Date(Date.now() + min * 60000), z = (n) => String(n).padStart(2, "0"); return `${z(d.getHours())}:${z(d.getMinutes())}`; };
const allDays = [0, 1, 2, 3, 4, 5, 6];
await test("hours: a daily limit can work only during set hours", async () => {
  await setStore({ sites: [site("lim.test")] });
  const p = await popup();
  await p.locator(".item .toggle-edit").click();
  await p.locator(".item .seg button[data-mode=limit]").click();
  await waitFor(async () => (await store("sites")).sites[0].limit === 30, "limit");
  ok(await p.locator(".item .sched-fields").isHidden(), "all day at first");
  await p.locator(".item .in-hours").click();
  await waitFor(async () => (await store("sites")).sites[0].schedule?.start === "09:00", "hours added");
  eq((await store("sites")).sites[0].limit, 30, "limit kept");
  ok(await p.locator(".item .sched-fields").isVisible() && await p.locator(".item .limit-fields").isVisible(), "both are shown");
  await p.locator(".item .seg button[data-mode=limit]").click();
  await sleep(300);
  ok((await store("sites")).sites[0].schedule, "clicking Daily limit again keeps the hours");
  await p.locator(".item .in-hours").click();
  await waitFor(async () => (await store("sites")).sites[0].schedule === null && (await store("sites")).sites[0].limit === 30, "all day again");
});

await test("hours: outside them a used-up limit doesn't block and no time is counted", async () => {
  const outside = { days: allDays, start: nowPlus(120), end: nowPlus(180) };
  await setStore({ sites: [site("lim.test", { limit: 1, schedule: outside })], usage: { key: todayKey(), secs: { "lim.test": 60 } } });
  const a = await ctx.newPage(), b = await ctx.newPage();
  await loads(a, "http://lim.test/", "opens outside the hours");
  await a.bringToFront(); await sleep(2000); await b.bringToFront(); await sleep(500);
  eq([(await store("usage")).usage.secs["lim.test"], await rules()], [60, []], "nothing counted, nothing blocked");
});

await test("hours: during them a used-up limit blocks, and the page says when it opens", async () => {
  const start = nowPlus(-5), end = nowPlus(30);
  const p = await blockedWith({ sites: [site("lim.test", { limit: 30, schedule: { days: allDays, start, end } })], usage: { key: todayKey(), secs: { "lim.test": 1800 } } }, "lim.test");
  await waitFor(async () => (await rules()).length === 1, "blocked");
  eq(await txt(p, "#headline"), "Daily limit reached", "headline");
  const endsToday = end > nowPlus(0);
  eq(await txt(p, "#side"), endsToday ? `Opens at ${end}` : "Resets at midnight", "when it opens");
  const pop = await popup();
  ok((await pop.locator(".item .sched").textContent()).startsWith("30 min used up"), "popup label");
});

// ---------------------------------------------------------------- wrap up
await test("no JavaScript errors on extension pages", async () => {
  eq(errors, [], "page errors");
});

await ctx.close();
server.close();
fs.rmSync(profile, { recursive: true, force: true });
const failed = results.filter((r) => r[1] === "FAIL");
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
