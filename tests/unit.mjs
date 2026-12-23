// Unit tests for the pure modules behind Insights (no browser needed).
// usage: npm run test:unit
import fs from "node:fs";
import * as i18n from "../extension/lib/i18n.js";
import { CATALOG, kindOf, siteOf } from "../extension/lib/categories.js";
import { PRESET_GROUPS } from "../extension/lib/presets.js";
import * as ins from "../extension/lib/insights.js";
import * as lockLib from "../extension/lib/lock.js";
import * as backup from "../extension/lib/backup.js";
import * as shared from "../extension/lib/shared.js";
import { addSpan, addTime, addVisit, badgeText, BADGE_COLOR, countable, fmt, hostOf, insights, lastDays, mood, MOOD_LEVEL, peakWindow, siteHours, spanText, suggestBlocks, suggestLimit, summarize } from "../extension/lib/insights.js";

// Outside the browser: chrome.i18n, reading the real message files.
const LOCALES = new URL("../extension/_locales/", import.meta.url);
const messagesOf = (l) => JSON.parse(fs.readFileSync(new URL(`${l}/messages.json`, LOCALES), "utf8"));
const languages = fs.existsSync(LOCALES) ? fs.readdirSync(LOCALES).filter((l) => !l.startsWith(".")).sort() : [];
let current = languages.includes("en") ? messagesOf("en") : {};
globalThis.chrome = { i18n: { getMessage: (key, subs = []) => (current[key]?.message || "").replace(/\$(\d)/g, (_, n) => subs[n - 1] ?? "") } };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const eq = (a, b, what = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, what) => { if (!c) throw new Error(`failed: ${what}`); };

// ---- categories ----
test("siteOf strips www and folds subdomains of a known site into the site", () => {
  eq(siteOf("www.reddit.com"), "reddit.com");
  eq(siteOf("m.youtube.com"), "youtube.com");
  eq(siteOf("old.reddit.com"), "reddit.com");
});
test("siteOf leaves an unknown host as it is", () => {
  eq(siteOf("blog.example.org"), "blog.example.org");
});
test("siteOf picks the most specific known site", () => {
  eq(siteOf("console.aws.amazon.com"), "aws.amazon.com");
  eq(siteOf("www.amazon.com"), "amazon.com");
  eq(siteOf("docs.google.com"), "docs.google.com");
});
test("kindOf: known sites are work or distraction, unknown ones neutral", () => {
  eq(kindOf("youtube.com"), "distraction");
  eq(kindOf("docs.google.com"), "work");
  eq(kindOf("aws.amazon.com"), "work");
  eq(kindOf("amazon.com"), "distraction");
  eq(kindOf("blog.example.org"), "neutral");
});
test("kindOf: the user's own choice for a site wins", () => {
  eq(kindOf("youtube.com", { "youtube.com": "work" }), "work");
  eq(kindOf("blog.example.org", { "blog.example.org": "distraction" }), "distraction");
});
test("every Quick add site counts as a distraction", () => {
  const domains = PRESET_GROUPS.flatMap((g) => g.items).flatMap((p) => p.domains).filter((d) => !d.includes("/"));
  for (const d of domains) eq(kindOf(siteOf(d)), "distraction", d);
  ok(Object.keys(CATALOG).length > domains.length, "catalog also has work sites");
});

// ---- recording ----
test("hostOf: only web pages are tracked", () => {
  eq(hostOf("https://www.Example.com/a?b=1"), "example.com");
  eq(hostOf("http://localhost:3000/x"), "localhost");
  eq(hostOf("chrome://extensions"), "");
  eq(hostOf("chrome-extension://abc/popup/popup.html"), "");
  eq(hostOf("about:blank"), "");
  eq(hostOf(undefined), "");
});
test("addTime adds seconds to the site and to the hour, by kind", () => {
  const day = {};
  addTime(day, "youtube.com", "distraction", 30, 22);
  addTime(day, "youtube.com", "distraction", 12.5, 22);
  addTime(day, "docs.google.com", "work", 60, 9);
  eq(day.s, { "youtube.com": 42.5, "docs.google.com": 60 });
  eq(day.h, { 22: [0, 42.5, 0], 9: [60, 0, 0] });
});
test("addVisit counts how many times a site was opened", () => {
  const day = {};
  addVisit(day, "reddit.com"); addVisit(day, "reddit.com"); addVisit(day, "x.com");
  eq(day.v, { "reddit.com": 2, "x.com": 1 });
});
test("countable: time counts only while someone is there", () => {
  eq(countable("active", false), true, "using the computer");
  eq(countable("idle", true), true, "no input, but the tab in front plays sound (a video)");
  eq(countable("idle", false), false, "no input and no sound: nobody is there");
  eq(countable("locked", true), false, "a locked screen never counts");
  eq(countable("locked", false), false);
});
test("lastDays lists day keys, oldest first, ending today", () => {
  eq(lastDays(3, new Date(2026, 10, 21, 15)), ["2026-11-19", "2026-11-20", "2026-11-21"]);
  eq(lastDays(2, new Date(2026, 0, 1, 0, 5)), ["2025-12-31", "2026-01-01"]);
});

// ---- summary ----
const DAYS = {
  "2026-11-20": { s: { "youtube.com": 3600, "docs.google.com": 7200, "blog.example.org": 600 }, v: { "youtube.com": 4 }, h: { 22: [0, 3000, 0], 23: [0, 600, 0], 10: [7200, 0, 600] } },
  "2026-11-21": { s: { "youtube.com": 1800, "reddit.com": 900 }, v: { "youtube.com": 2, "reddit.com": 9 }, h: { 22: [0, 2700, 0] } },
};
test("summarize adds up a period by kind", () => {
  const s = summarize(DAYS, ["2026-11-20", "2026-11-21"]);
  eq(s.total, 14100);
  eq(s.byKind, { work: 7200, distraction: 6300, neutral: 600 });
  eq(s.days, 2);
});
test("summarize lists sites by time, with visits and kind", () => {
  const s = summarize(DAYS, ["2026-11-20", "2026-11-21"]);
  eq(s.sites.map((x) => x.site), ["docs.google.com", "youtube.com", "reddit.com", "blog.example.org"]);
  eq(s.sites[1], { site: "youtube.com", secs: 5400, visits: 6, kind: "distraction" });
});
test("summarize gives one row per day, also for days with no data", () => {
  const s = summarize(DAYS, ["2026-11-19", "2026-11-20", "2026-11-21"]);
  eq(s.perDay, [
    { key: "2026-11-19", work: 0, distraction: 0, neutral: 0 },
    { key: "2026-11-20", work: 7200, distraction: 3600, neutral: 600 },
    { key: "2026-11-21", work: 0, distraction: 2700, neutral: 0 },
  ]);
  eq(s.days, 2, "days with data");
});
test("summarize gives distraction seconds for each hour of the day", () => {
  const s = summarize(DAYS, ["2026-11-20", "2026-11-21"]);
  eq(s.hours.length, 24);
  eq(s.hours[22], 5700); eq(s.hours[23], 600); eq(s.hours[10], 0);
});
test("summarize follows the user's own choice of kind", () => {
  const s = summarize(DAYS, ["2026-11-20", "2026-11-21"], { "youtube.com": "work" });
  eq(s.byKind, { work: 12600, distraction: 900, neutral: 600 });
});

// ---- advice ----
test("suggestLimit proposes clearly less than the current daily average", () => {
  eq(suggestLimit(100), 60);
  eq(suggestLimit(50), 30);
  eq(suggestLimit(25), 15);
  eq(suggestLimit(200), 120);
  eq(suggestLimit(400), 180);
});
test("mood follows today's distraction time", () => {
  eq(mood(0), "calm");
  eq(mood(20 * 60), "calm");
  eq(mood(45 * 60), "watching");
  eq(mood(100 * 60), "annoyed");
  eq(mood(200 * 60), "furious");
});
test("badgeText fits today's distraction time in the 4 characters of the toolbar badge", () => {
  eq(badgeText(0), "0m");
  eq(badgeText(59), "0m");
  eq(badgeText(25 * 60 + 40), "25m");
  eq(badgeText(100 * 60), "1h40");
  eq(badgeText(125 * 60), "2h05");
  eq(badgeText(120 * 60), "2h");
  eq(badgeText(12 * 3600 + 30 * 60), "12h");
});
test("every mood has a badge color", () => {
  for (const m of Object.keys(MOOD_LEVEL)) ok(/^#[0-9a-f]{6}$/.test(BADGE_COLOR[m]), m);
});
test("moods are ordered from calm to furious", () => {
  ok(MOOD_LEVEL.calm < MOOD_LEVEL.watching && MOOD_LEVEL.watching < MOOD_LEVEL.annoyed && MOOD_LEVEL.annoyed < MOOD_LEVEL.furious, "order");
});
test("fmt writes durations the short way", () => {
  eq(fmt(0), "0m"); eq(fmt(40), "<1m"); eq(fmt(59 * 60), "59m"); eq(fmt(3600), "1h"); eq(fmt(2 * 3600 + 5 * 60), "2h 5m");
});
test("insights: with almost no data it only says so", () => {
  const out = insights(summarize({}, ["2026-11-21"]), null);
  eq(out.map((i) => i.id), ["empty"]);
});
test("insights: names the top distraction, without an action (actions live in the suggestions)", () => {
  const keys = lastDays(7, new Date(2026, 10, 21));
  const days = Object.fromEntries(keys.map((k) => [k, { s: { "youtube.com": 100 * 60, "docs.google.com": 3600 }, v: {}, h: { 22: [0, 6000, 0], 10: [3600, 0, 0] } }]));
  const top = insights(summarize(days, keys), null).find((i) => i.id === "top");
  ok(top, "top insight exists");
  ok(top.text.includes("youtube.com"), "names the site");
  eq(top.action, undefined);
});
test("insights: compares distraction time with the period before", () => {
  const cur = summarize({ a: { s: { "youtube.com": 6000 } } }, ["a"]);
  const prev = summarize({ b: { s: { "youtube.com": 3000 } } }, ["b"]);
  const t = insights(cur, prev).find((i) => i.id === "trend");
  ok(t && /100%/.test(t.text) && t.tone === "bad", "says it doubled");
  const t2 = insights(prev, cur).find((i) => i.id === "trend");
  ok(t2 && /50%/.test(t2.text) && t2.tone === "good", "says it halved");
});
test("insights: points at the hours where most distraction happens", () => {
  const keys = lastDays(7, new Date(2026, 10, 21));
  const days = Object.fromEntries(keys.map((k) => [k, { s: { "youtube.com": 4000 }, v: {}, h: { 22: [0, 2000, 0], 23: [0, 1500, 0], 14: [0, 500, 0] } }]));
  const p = insights(summarize(days, keys), null).find((i) => i.id === "peak");
  ok(p && p.text.includes("22:00") && p.text.includes("00:00"), `names the window, got: ${p && p.text}`);
});
test("insights: mentions a site that was opened very often", () => {
  const cur = summarize({ a: { s: { "reddit.com": 1800 }, v: { "reddit.com": 40 } } }, ["a"]);
  const o = insights(cur, null).find((i) => i.id === "opens");
  ok(o && o.text.includes("reddit.com") && o.text.includes("40"), "names site and count");
});

// ---- when a site is used ----
test("addSpan keeps the minutes of the day a site was used, joining steps that follow each other", () => {
  const day = {};
  addSpan(day, "youtube.com", 600.2, 601.1);   // 10:00 to 10:01
  addSpan(day, "youtube.com", 601.1, 602.5);   // next step: joins
  addSpan(day, "youtube.com", 602.9, 603.4);   // less than a minute later: joins
  addSpan(day, "youtube.com", 700, 705);       // much later: a new range
  addSpan(day, "x.com", 610, 611);
  eq(day.t, { "youtube.com": [[600, 604], [700, 705]], "x.com": [[610, 611]] });
});
test("addSpan starts at midnight when a step began the day before", () => {
  const day = {};
  addSpan(day, "youtube.com", -2, 1.5);
  eq(day.t["youtube.com"], [[0, 2]]);
});
test("addSpan keeps a day small: past 48 ranges for a site, the two closest are joined", () => {
  const day = {};
  for (let i = 0; i < 60; i++) addSpan(day, "x.com", i * 10, i * 10 + 2);
  eq(day.t["x.com"].length, 48);
  eq(day.t["x.com"][47], [590, 592], "the newest range is kept as it is");
  eq(day.t["x.com"][0][0], 0, "and the day still starts where it started");
});
test("siteHours spreads the ranges of a period over the 24 hours, in minutes", () => {
  const days = {
    a: { t: { "youtube.com": [[1310, 1340]], "x.com": [[60, 90]] } },   // 21:50 to 22:20
    b: { t: { "youtube.com": [[1320, 1380]] } },                        // 22:00 to 23:00
  };
  const h = siteHours(days, ["a", "b"]);
  eq(h["youtube.com"][21], 10);
  eq(h["youtube.com"][22], 80);
  eq(h["youtube.com"][23], 0);
  eq(h["x.com"][1], 30);
  eq(siteHours({ c: { s: { "old.test": 5 } } }, ["c"]), {}, "days recorded before ranges existed give nothing");
});
const hoursWith = (o) => { const h = new Array(24).fill(0); for (const [k, v] of Object.entries(o)) h[k] = v; return h; };
test("peakWindow finds the shortest stretch of up to 3 hours that holds at least 75% of the use", () => {
  eq(peakWindow(hoursWith({ 22: 50, 23: 40, 9: 10 })), { start: "22:00", end: "00:00", share: 0.9 });
  eq(peakWindow(hoursWith({ 14: 80, 9: 20 })), { start: "14:00", end: "15:00", share: 0.8 });
  eq(peakWindow(hoursWith({ 22: 60, 23: 40 })), { start: "22:00", end: "00:00", share: 1 }, "60% in one hour is not enough: the block would miss the rest");
  eq(peakWindow(hoursWith({ 23: 40, 0: 30, 1: 20, 12: 10 })), { start: "23:00", end: "02:00", share: 0.9 }, "wraps past midnight");
  eq(peakWindow(hoursWith({ 8: 10, 11: 10, 14: 10, 17: 10, 20: 10 })), null, "spread through the day");
  eq(peakWindow(new Array(24).fill(0)), null, "no data");
});
test("spanText lists today's ranges, the longest few in time order", () => {
  eq(spanText([[552, 580], [1265, 1390]]), "09:12-09:40, 21:05-23:10");
  eq(spanText([[0, 10], [100, 102], [200, 260], [300, 400], [500, 501]]), "00:00-00:10, 03:20-04:20, 05:00-06:40 +2 more");
  eq(spanText([[1430, 1440]]), "23:50-00:00");
  eq(spanText([]), "");
});

// ---- suggested blocks ----
const period = (sites, n = 7) => ({ days: n, sites });
const flat = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, hoursWith(v)]));
test("suggestBlocks: a site checked often for a moment at a time gets a block", () => {
  const cur = period([{ site: "x.com", secs: 7 * 30 * 60, visits: 7 * 20, kind: "distraction" }]);
  const [s] = suggestBlocks(cur, {}, []);
  eq(s.site, "x.com");
  eq(s.actions, [{ type: "block", site: "x.com" }, { type: "limit", site: "x.com", minutes: 15 }]);
  ok(s.text.includes("20 times a day"), s.text);
});
test("suggestBlocks: a site used mostly at the same hours gets a block for those hours", () => {
  const cur = period([{ site: "youtube.com", secs: 7 * 100 * 60, visits: 7 * 4, kind: "distraction" }]);
  const [s] = suggestBlocks(cur, flat({ "youtube.com": { 22: 400, 23: 300 } }), []);
  eq(s.actions[0], { type: "schedule", site: "youtube.com", start: "22:00", end: "00:00" });
  eq(s.actions[1], { type: "limit", site: "youtube.com", minutes: 60 });
  ok(s.text.includes("22:00") && s.text.includes("1h 40m"), s.text);
});
test("suggestBlocks: a heavy site with no clear hours gets a daily limit", () => {
  const cur = period([{ site: "reddit.com", secs: 7 * 50 * 60, visits: 7 * 3, kind: "distraction" }]);
  const [s] = suggestBlocks(cur, flat({ "reddit.com": { 8: 50, 12: 50, 16: 50, 20: 50 } }), []);
  eq(s.actions, [{ type: "limit", site: "reddit.com", minutes: 30 }, { type: "block", site: "reddit.com" }]);
});
test("suggestBlocks: skips work sites, sites already on the list and small ones, biggest first, at most 4", () => {
  const big = (site, min, kind = "distraction") => ({ site, secs: 7 * min * 60, visits: 7, kind });
  const cur = period([big("a.com", 90), big("docs.google.com", 300, "work"), big("b.com", 80), big("c.com", 70), big("d.com", 60), big("e.com", 50), big("f.com", 40), big("tiny.com", 5)]);
  eq(suggestBlocks(cur, {}, ["b.com"]).map((s) => s.site), ["a.com", "c.com", "d.com", "e.com"]);
  eq(suggestBlocks(period([big("tiny.com", 5)]), {}, []), []);
});

// ---- the one-minute check ----
const ticks = (st = {}, now = new Date()) => shared.needsTick({ sites: [], passes: {}, focus: null, ...st }, now);
const entry = (extra = {}) => ({ domain: "a.com", enabled: true, schedule: null, ...extra });
const hours = { days: [1], start: "09:00", end: "17:00" };
test("needsTick: not needed with an empty list or sites that are always blocked", () => {
  eq(ticks(), false);
  eq(ticks({ sites: [entry()] }), false);
});
test("needsTick: a schedule alone doesn't need it: an alarm wakes the worker when it starts or ends", () => eq(ticks({ sites: [entry({ schedule: hours })] }), false));
// Dates built from parts, so the test runs the same in every time zone. June 2026: the 1st is a Monday.
const jun = (d, h, m = 0) => new Date(2026, 5, d, h, m);
const change = (sites, now) => shared.nextScheduleChange({ sites, passes: {}, focus: null }, now);
test("nextScheduleChange: the start of the next window, then its end", () => {
  eq(change([entry({ schedule: hours })], jun(1, 8, 30)), jun(1, 9), "before it starts");
  eq(change([entry({ schedule: hours })], jun(1, 12)), jun(1, 17), "while it runs");
  eq(change([entry({ schedule: hours })], jun(1, 17, 30)), jun(8, 9), "after it: next Monday");
});
test("nextScheduleChange: the earliest of several sites, overnight windows and extra windows", () => {
  const night = entry({ schedule: { days: [1], start: "22:00", end: "06:00" } });
  const two = entry({ schedule: { days: [1], start: "09:00", end: "10:00", more: [{ start: "14:00", end: "15:00" }] } });
  eq(change([night, two], jun(1, 10, 30)), jun(1, 14), "the extra window comes first");
  eq(change([night], jun(2, 1)), jun(2, 6), "an overnight window ends the next morning");
});
test("nextScheduleChange: none for paused entries, limits or a list without schedules", () => {
  eq(change([entry({ schedule: hours, enabled: false }), entry({ schedule: hours, limit: 30 }), entry()], jun(1, 8)), null);
});
test("needsTick: needed for an enabled daily limit, so it can count and reset at midnight", () => eq(ticks({ sites: [entry({ limit: 30 })] }), true));
test("needsTick: a paused schedule or limit does not need it", () => eq(ticks({ sites: [entry({ schedule: hours, enabled: false }), entry({ limit: 30, enabled: false })] }), false));
test("needsTick: needed during a focus session, not after it", () => {
  const now = new Date();
  eq(ticks({ focus: { until: now.getTime() + 1000, mode: "all" } }, now), true);
  eq(ticks({ focus: { until: now.getTime() - 1000, mode: "all" } }, now), false);
});
test("needsTick: needed while a pass is running, not after it", () => {
  const now = new Date();
  eq(ticks({ passes: { "a.com": now.getTime() + 1000 } }, now), true);
  eq(ticks({ passes: { "a.com": now.getTime() - 1000 } }, now), false);
});
// ---- how often to check, and how much time a step counts ----
const every = (st = {}, counting = false, now = new Date()) => shared.tickMinutes({ sites: [], passes: {}, focus: null, ...st }, counting, now);
test("tickMinutes: 0 when nothing needs a check", () => eq(every({ sites: [entry()] }), 0));
test("tickMinutes: 5 when only Insights is counting", () => eq(every({ sites: [entry()] }, true), 5));
test("tickMinutes: 1 for limits, focus sessions and passes, also while Insights is counting; a schedule alone doesn't change it", () => {
  const now = new Date(), later = now.getTime() + 1000;
  eq(every({ sites: [entry({ schedule: hours })] }, false), 0, "schedule, nothing counting");
  eq(every({ sites: [entry({ schedule: hours })] }, true), 5, "schedule, Insights counting");
  for (const counting of [false, true]) {
    eq(every({ sites: [entry({ limit: 30 })] }, counting), 1, "limit");
    eq(every({ focus: { until: later, mode: "all" } }, counting, now), 1, "focus");
    eq(every({ passes: { "a.com": later } }, counting, now), 1, "pass");
  }
});
test("tickMinutes: something paused or finished doesn't speed it up", () => {
  const now = new Date(), before = now.getTime() - 1000;
  eq(every({ sites: [entry({ schedule: hours, enabled: false }), entry({ limit: 30, enabled: false })], focus: { until: before, mode: "all" }, passes: { "a.com": before } }, true, now), 5);
});
test("stepSeconds: the one-minute check counts up to 70 s, as before", () => {
  eq([ins.stepSeconds(12.5, 1), ins.stepSeconds(60, 1), ins.stepSeconds(70, 1), ins.stepSeconds(3600, 1)], [12.5, 60, 70, 70]);
});
test("stepSeconds: the 5-minute check counts a full step, and a late first one", () => {
  eq([ins.stepSeconds(3, 5), ins.stepSeconds(300, 5), ins.stepSeconds(331, 5)], [3, 300, 331]);
});
test("stepSeconds: after a longer gap (the computer slept) it counts 70 s at most", () => {
  eq([ins.stepSeconds(600, 5), ins.stepSeconds(28800, 5), ins.stepSeconds(28800, 0)], [70, 70, 70]);
});
test("stepSeconds: a clock that moved back counts nothing", () => eq([ins.stepSeconds(-30, 1), ins.stepSeconds(-30, 5)], [0, 0]));
test("stepStart: time is saved under the day and hour it started in", () => {
  eq(ins.stepStart(new Date(2026, 10, 3, 14, 0, 0), 300), { day: "2026-11-03", hour: 13, from: 835 });
  eq(ins.stepStart(new Date(2026, 10, 4, 0, 0, 0), 300), { day: "2026-11-03", hour: 23, from: 1435 });
  eq(ins.stepStart(new Date(2026, 10, 4, 9, 30, 30), 30), { day: "2026-11-04", hour: 9, from: 570 });
});

// ---- why a site is blocked ----
const at = (d, h, m = 0) => new Date(2026, 10, d, h, m); // 2026-11-02 is a Monday
const sched = (days, start, end) => ({ domain: "a.com", enabled: true, schedule: { days, start, end } });
const hhmm = (d) => d && `${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
test("scheduleEnd: the end of today's window", () => eq(hhmm(shared.scheduleEnd(sched([1, 2, 3, 4, 5], "09:00", "18:00"), at(2, 10))), "2 18:00"));
test("scheduleEnd: an overnight window ends the next morning", () => {
  const s = sched([1], "23:00", "07:00");
  eq(hhmm(shared.scheduleEnd(s, at(2, 23, 30))), "3 07:00");
  eq(hhmm(shared.scheduleEnd(s, at(3, 2))), "3 07:00");
});
test("scheduleEnd: all-day windows in a row end after the last day", () => eq(hhmm(shared.scheduleEnd(sched([6, 0], "00:00", "00:00"), at(7, 12))), "9 00:00"));
test("scheduleEnd: null when the window never ends or is not active", () => {
  eq(shared.scheduleEnd(sched([0, 1, 2, 3, 4, 5, 6], "00:00", "00:00"), at(2, 10)), null);
  eq(shared.scheduleEnd(sched([1], "09:00", "18:00"), at(2, 20)), null);
});
const reason = (entries, extra = {}, now = at(2, 10)) => shared.blockReason("a.com", { sites: entries, passes: {}, usage: {}, focus: null, allow: [], ...extra }, now)?.kind;
test("blockReason: always, schedule and used-up limit", () => {
  eq(reason([{ domain: "a.com", enabled: true, schedule: null }]), "always");
  eq(reason([sched([1], "09:00", "18:00")]), "schedule");
  eq(reason([{ domain: "a.com", enabled: true, schedule: null, limit: 30 }], { usage: { key: "2026-11-02", secs: { "a.com": 1800 } } }), "limit");
});
test("blockReason: a focus session comes first, also for sites that are not on the list", () => {
  const focus = { until: at(2, 10, 20).getTime(), mode: "all" };
  eq(reason([], { focus }), "focus");
  eq(reason([sched([1], "09:00", "18:00")], { focus }), "focus");
});
test("blockReason: null when the site is not blocked now", () => {
  eq(shared.blockReason("a.com", { sites: [], passes: {}, usage: {}, focus: null, allow: [] }, at(2, 10)), null);
});

// ---- charts on the blocked page ----
const since = (d) => at(d, 8).getTime();
test("turnOn: keeps the first start date and forgets that the offer was hidden", () => {
  eq(ins.turnOn({ hidden: true }, 500), { on: true, since: 500 });
  eq(ins.turnOn({ on: false, since: 100 }, 500), { on: true, since: 100 });
});
test("addTry: counts per day and site, and drops days older than we keep", () => {
  const t = ins.addTry({ "2020-01-01": { "a.com": 4 }, "2026-11-01": { "a.com": 2 } }, "a.com", at(2, 10));
  eq(t, { "2026-11-01": { "a.com": 2 }, "2026-11-02": { "a.com": 1 } });
  eq(ins.addTry(t, "a.com", at(2, 11))["2026-11-02"], { "a.com": 2 });
});
test("siteCharts: 7 days of minutes, and no value for days before Insights was on", () => {
  const c = ins.siteCharts({ days: { "2026-11-07": { s: { "a.com": 600 } }, "2026-11-08": { s: { "a.com": 1800, "b.com": 999 } } }, since: since(7), site: "a.com", key: "a.com", now: at(8, 20) });
  eq(c.time.values, [null, null, null, null, null, 10, 30]);
  eq(c.time.total, 40);
  eq(c.time.change, null, "no comparison without 7 earlier days");
});
test("siteCharts: compares with the 7 days before only when Insights covered them all", () => {
  const days = { "2026-11-12": { s: { "a.com": 3600 } }, "2026-11-18": { s: { "a.com": 1200 } } };
  eq(ins.siteCharts({ days, since: since(8), site: "a.com", key: "a.com", now: at(21, 20) }).time.change, -40);
  eq(ins.siteCharts({ days, since: since(9), site: "a.com", key: "a.com", now: at(21, 20) }).time.change, null);
});
test("siteCharts: tries use the exact entry and start with the first saved day", () => {
  const c = ins.siteCharts({ days: {}, tries: { "2026-11-07": { "a.com/shorts": 3, "a.com": 9 }, "2026-11-08": { "a.com/shorts": 1 } }, since: since(1), site: "a.com", key: "a.com/shorts", now: at(8, 20) });
  eq(c.tries.values, [null, null, null, null, null, 3, 1]);
  eq(c.tries.total, 4);
});
test("siteCharts: minutes by hour and the busiest 2 hours", () => {
  const c = ins.siteCharts({ days: { "2026-11-08": { t: { "a.com": [[1260, 1310], [1330, 1370]] } } }, since: since(1), site: "a.com", key: "a.com", now: at(8, 23) });
  eq([c.hours.values[21], c.hours.values[22], c.hours.values[9]], [50, 40, 0]);
  eq(c.hours.peak, 21);
  eq(ins.siteCharts({ days: {}, since: since(1), site: "a.com", key: "a.com", now: at(8, 23) }).hours.peak, null);
});
test("niceMax: a round number at or above the tallest bar", () => {
  eq([ins.niceMax([null, 0], "min"), ins.niceMax([61, 30], "min"), ins.niceMax([9], "count"), ins.niceMax([130], "count")], [5, 90, 10, 200]);
});

// ---- several time windows, and a limit during set hours ----
const split = { domain: "a.com", enabled: true, schedule: { days: [1, 2, 3, 4, 5], start: "09:00", end: "12:00", more: [{ start: "13:00", end: "18:00" }] } };
test("windows: active in each window, not between them or on other days", () => {
  eq([at(2, 9), at(2, 11, 59), at(2, 12), at(2, 12, 59), at(2, 13), at(2, 18), at(7, 10)].map((t) => shared.isActive(split, t)), [true, true, false, false, true, false, false]);
});
test("windows: an extra overnight window belongs to the day it starts", () => {
  const s = { ...split, schedule: { ...split.schedule, days: [1], more: [{ start: "23:00", end: "07:00" }] } };
  eq([at(2, 23, 30), at(3, 6), at(3, 8), at(4, 6)].map((t) => shared.isActive(s, t)), [true, true, false, false]);
});
test("windows: the block ends with the current window, or after windows that touch", () => {
  eq(hhmm(shared.scheduleEnd(split, at(2, 10))), "2 12:00");
  eq(hhmm(shared.scheduleEnd(split, at(2, 14))), "2 18:00");
  eq(hhmm(shared.scheduleEnd({ ...split, schedule: { ...split.schedule, more: [{ start: "12:00", end: "18:00" }] } }, at(2, 10))), "2 18:00");
});
test("windows: described in one line; one window reads as before", () => {
  eq(shared.describeSchedule(split.schedule), "Weekdays, 09:00-12:00, 13:00-18:00");
  eq(shared.describeSchedule({ ...split.schedule, more: undefined }), "Weekdays, 09:00-12:00");
  eq(shared.describeSchedule({ ...split.schedule, more: [{ start: "08:00", end: "08:00" }] }), "Weekdays, all day");
});
const both = { domain: "a.com", enabled: true, limit: 30, schedule: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" } };
const stOf = (site, secs) => ({ sites: [site], passes: {}, focus: null, allow: [], usage: { key: "2026-11-02", secs: { "a.com": secs } } });
test("limit + schedule: the limit works only during the hours", () => {
  eq(shared.siteStatus(both, stOf(both, 0), at(2, 10)), "limit");
  eq(shared.siteStatus(both, stOf(both, 1800), at(2, 10)), "blocked");
  eq(shared.siteStatus(both, stOf(both, 1800), at(2, 20)), "idle");
  eq(shared.siteStatus({ ...both, schedule: null }, stOf(both, 1800), at(2, 20)), "blocked", "a limit on its own works all day, as before");
});
test("limit + schedule: a used-up limit opens at the end of the hours or at midnight, whichever is first", () => {
  eq(hhmm(shared.limitEnd(both, at(2, 10))), "2 18:00");
  eq(hhmm(shared.limitEnd({ ...both, schedule: null }, at(2, 10))), "3 00:00");
  eq(hhmm(shared.limitEnd({ ...both, schedule: { days: [1], start: "20:00", end: "02:00" } }, at(2, 21))), "3 00:00");
});

// ---- the lock ----
const T = 1_000_000_000_000, MIN = 60000;
const L = (extra = {}) => ({ mode: "wait", minutes: 5, ...extra });
test("lock: off, locked, waiting, open for 5 minutes, then locked again", () => {
  eq([lockLib.lockState(null, T), lockLib.lockState({}, T), lockLib.lockState(L(), T)], ["off", "off", "locked"]);
  const asked = lockLib.askToOpen(L(), T);
  eq([T, T + 5 * MIN - 1, T + 5 * MIN, T + 10 * MIN - 1, T + 10 * MIN].map((t) => lockLib.lockState(asked, t)), ["waiting", "waiting", "open", "open", "locked"]);
  eq([T, T + 5 * MIN].map((t) => lockLib.changesLocked(asked, t)), [true, false]);
});
test("lock: no lock means changes are allowed", () => eq(lockLib.changesLocked(undefined, T), false));
test("lock: asking again doesn't shorten or restart the wait, and closing it locks at once", () => {
  const asked = lockLib.askToOpen(L(), T);
  eq(lockLib.askToOpen(asked, T + MIN), asked);
  eq(lockLib.closeLock(asked), L());
});
test("lock: the code lock can't be opened by asking, only with the right code", () => {
  const c = { mode: "code" };
  eq(lockLib.askToOpen(c, T), c);
  eq(lockLib.lockState(lockLib.openWithCode(c, "ABCD-EFGH", " abcd efgh ", T), T), "open");
  eq(lockLib.openWithCode(c, "ABCD-EFGH", "ABCD-EFGX", T), null);
  eq(lockLib.openWithCode(L(), "ABCD", "ABCD", T), null, "not for the waiting lock");
  eq(lockLib.openWithCode(c, "", "", T), null);
});
test("lock: a clock moved back doesn't leave it waiting for longer than the wait", () => {
  eq(lockLib.lockState(L({ openFrom: T + 60 * MIN }), T), "locked");
});
test("lock: random codes are 24 easy characters in groups of four, and differ", () => {
  const a = lockLib.randomCode(), b = lockLib.randomCode();
  ok(/^([A-HJKMNP-Z2-9]{4}-){5}[A-HJKMNP-Z2-9]{4}$/.test(a), a);
  ok(a !== b, "two codes differ");
});

// ---- groups ----
const WORK = { id: "g1", name: "Work hours", enabled: true, schedule: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" } };
test("groups: a site in a group follows the group's hours and has no daily limit of its own", () => {
  const site = { id: "a", domain: "reddit.com", enabled: true, schedule: null, limit: 30, group: "g1" };
  const got = shared.effective(site, [WORK]);
  eq(got.schedule, WORK.schedule, "schedule");
  eq(got.limit, undefined, "limit");
  eq(site.schedule, null, "the stored site is left as it is");
  ok(shared.isActive(got, new Date(2026, 11, 7, 10, 0)) && !shared.isActive(got, new Date(2026, 11, 7, 19, 0)), "blocked at 10:00 on a Monday, open at 19:00");
});
test("groups: pausing the group pauses its sites, and a paused site stays paused", () => {
  const site = { id: "a", domain: "reddit.com", enabled: true, schedule: null, group: "g1" };
  eq(shared.effective(site, [{ ...WORK, enabled: false }]).enabled, false);
  eq(shared.effective({ ...site, enabled: false }, [WORK]).enabled, false);
  eq(shared.effective(site, [{ ...WORK, schedule: null }]).schedule, null, "an always group");
});
test("groups: a site without a group, or whose group is gone, keeps its own rule", () => {
  const own = { id: "a", domain: "reddit.com", enabled: true, schedule: null, limit: 30 };
  eq(shared.effective(own, [WORK]), own);
  eq(shared.effective({ ...own, group: "gone" }, [WORK]).limit, 30);
  eq(shared.applyGroups([own, { ...own, id: "b", group: "g1" }], [WORK]).map((s) => !!s.schedule), [false, true]);
});
test("backup: groups are saved with their sites and load back", () => {
  const all = { sites: [{ id: "a", domain: "reddit.com", enabled: true, schedule: null, group: "g1" }, { id: "b", domain: "x.com", enabled: true, schedule: null }], groups: [{ ...WORK, closed: true }] };
  const file = JSON.parse(backup.makeBackup(all));
  eq(file.groups, [{ name: "Work hours", enabled: true, schedule: WORK.schedule }]);
  eq(file.sites.map((s) => s.group), [0, undefined]);
  const got = backup.readBackup(JSON.stringify(file));
  eq(got.groups.length, 1);
  eq(got.sites[0].group, got.groups[0].id, "the site points at the new group id");
  eq(got.sites[1].group, undefined);
  eq(backup.readBackup(backup.makeBackup({ sites: [] })).groups, [], "a file without groups clears them");
});
test("backup: a bad group, or a site in a group that isn't there, refuses the file", () => {
  const file = (x) => { try { return backup.readBackup(JSON.stringify({ app: "busted", version: 1, sites: [], ...x })); } catch (e) { return e.message; } };
  eq(file({ groups: [{ name: "", schedule: null }] }), "This backup has a site Busted can't read, so nothing was changed.");
  eq(file({ groups: [{ name: "Work", schedule: { days: [9], start: "09:00", end: "18:00" } }] }), "This backup has a site Busted can't read, so nothing was changed.");
  eq(file({ sites: [{ domain: "x.com", enabled: true, schedule: null, group: 3 }], groups: [] }), "This backup has a site Busted can't read, so nothing was changed.");
});

// ---- backup ----
const full = {
  sites: [{ id: "x", domain: "youtube.com", path: "/shorts", enabled: true, schedule: null }, { id: "y", domain: "a.com", enabled: false, limit: 30, schedule: split.schedule }],
  focusAllow: ["docs.google.com", "localhost"], focusPrefs: { minutes: 50, mode: "all" }, siteKinds: { "a.com": "work" },
  stats: { x: 1 }, tries: { d: {} }, "act:2026-11-02": { s: {} }, insights: { on: true }, usage: { key: "k" }, passes: { "a.com": 9 }, spins: {}, lock: { mode: "wait", minutes: 5 }, focus: { until: 9 },
};
test("backup: holds the list and settings, and none of the activity, passes or lock", () => {
  const b = JSON.parse(backup.makeBackup(full));
  eq(Object.keys(b).sort(), ["app", "focusAllow", "focusPrefs", "siteKinds", "sites", "version"]);
  ok(!/act:|stats|tries|insights|usage|passes|"id"/.test(JSON.stringify(b)), "nothing private");
});
test("backup: what is saved loads back the same, with new ids", () => {
  const got = backup.readBackup(backup.makeBackup(full));
  const strip = (l) => l.map(({ id, ...s }) => s);
  eq(strip(got.sites), strip(full.sites).map((s) => ({ domain: s.domain, ...(s.path ? { path: s.path } : {}), enabled: s.enabled, schedule: s.schedule, ...(s.limit ? { limit: s.limit } : {}) })));
  ok(got.sites.every((s) => s.id && !["x", "y"].includes(s.id)), "new ids");
  eq([got.focusAllow, got.focusPrefs, got.siteKinds], [full.focusAllow, full.focusPrefs, full.siteKinds]);
});
const load = (x) => { try { return backup.readBackup(typeof x === "string" ? x : JSON.stringify({ app: "busted", version: 1, sites: [], ...x })); } catch (e) { return e.message; } };
test("backup: other files and newer versions are refused with a clear message", () => {
  eq(load("hello"), "This isn't a Busted backup file.");
  eq(load("null"), "This isn't a Busted backup file.");
  eq(load({ app: "other" }), "This isn't a Busted backup file.");
  eq(load({ version: 2 }), "This backup is from a newer version of Busted. Update Busted first.");
});
test("backup: one bad entry refuses the whole file, so a list is never half loaded", () => {
  const bad = (s) => load({ sites: [{ domain: "a.com", enabled: true, schedule: null }, s] });
  const sch = (x) => ({ domain: "b.com", enabled: true, schedule: { days: [1], start: "09:00", end: "10:00", ...x } });
  for (const s of [null, {}, { domain: "not a domain" }, { domain: "b.com", path: "/<x>" }, { domain: "b.com", limit: 0 }, { domain: "b.com", limit: 601 }, { domain: "b.com", limit: 1.5 },
    sch({ days: [7] }), sch({ days: "1" }), sch({ start: "25:00" }), sch({ end: "9" }), sch({ more: {} }), sch({ more: [{ start: "09:00" }] }), sch({ more: Array(9).fill({ start: "09:00", end: "10:00" }) })]) {
    eq(bad(s), "This backup has a site Busted can't read, so nothing was changed.", JSON.stringify(s));
  }
});
test("backup: repeated sites load once, and unknown settings are ignored", () => {
  const got = load({ sites: [{ domain: "a.com" }, { domain: "A.com" }], focusPrefs: { minutes: 9999, mode: "x" }, focusAllow: ["<b>", 5], siteKinds: { "a.com": "evil", "b.com": "work" }, insights: { on: false }, lock: null });
  eq([got.sites.length, got.sites[0].enabled, got.focusPrefs, got.focusAllow, got.siteKinds], [1, true, undefined, [], { "b.com": "work" }]);
  eq(["insights" in got, "lock" in got], [false, false]);
});

// ---- languages ----
const ALL = ["de", "en", "es", "he", "it", "pt_BR", "ro", "ru", "sv", "vi", "zh_CN"];
const src = (f) => fs.readFileSync(new URL(`../extension/${f}`, import.meta.url), "utf8");
const PAGES = ["popup/popup", "dashboard/dashboard", "blocked/blocked", "settings/settings"];
const codeFiles = [...PAGES.map((f) => `${f}.js`), "blocked/charts.js", ...["shared", "insights", "categories", "backup", "lock-ui", "presets", "i18n", "rate", "focus", "browser"].map((f) => `lib/${f}.js`)];
const pluralKeys = (en) => [...new Set(Object.keys(en).filter((k) => k.endsWith("_other")).map((k) => k.slice(0, -6)))];
// The forms for numbers Busted can show (Spanish, Italian and Portuguese also have one for a million).
const formsOf = (lang) => { const r = new Intl.PluralRules(lang); return [...new Set(Array.from({ length: 1001 }, (_, n) => r.select(n)))]; };
const usedOnce = (lang, form) => { const r = new Intl.PluralRules(lang); return Array.from({ length: 1001 }, (_, n) => r.select(n)).filter((f) => f === form).length === 1; };
// ---- the review request ----
const rateLib = await import("../extension/lib/rate.js").catch(() => ({}));
test("rate: asks only after 3 days and once Busted has helped, and never twice", () => {
  ok(rateLib.readyToAsk, "lib/rate.js has readyToAsk");
  const DAY = 24 * 3600 * 1000, now = Date.now(), old = { since: now - 4 * DAY };
  const ask = (rate, helped) => rateLib.readyToAsk(rate, helped, now);
  eq(ask(old, {}), false, "3 days alone are not enough");
  eq(ask(old, { helpedBlocks: 4 }), false, "4 blocked visits are not enough");
  eq(ask(old, { helpedBlocks: 5 }), true, "5 blocked visits");
  eq(ask(old, { helpedFocus: true }), true, "a finished focus session");
  eq(ask({ since: now - 2 * DAY }, { helpedBlocks: 5, helpedFocus: true }), false, "not in the first 3 days");
  eq(ask({ since: now - 3 * DAY }, { helpedBlocks: 5 }), true, "from exactly 3 days on");
  for (const answer of ["yes", "no"]) eq(ask({ ...old, answer }, { helpedBlocks: 5 }), false, `never again after ${answer}`);
});
test("rate: the count of blocked visits stops at 5", () => {
  ok(rateLib.countBlock, "lib/rate.js has countBlock");
  eq([undefined, 0, 4, 5, 9, "x"].map((n) => rateLib.countBlock(n)), [1, 1, 5, 5, 5, 1]);
});
test("rate: a focus session counts only if it ran to its end", () => {
  ok(rateLib.ranToEnd, "lib/rate.js has ranToEnd");
  eq(rateLib.ranToEnd({ until: 1000 }), true, "ran out");
  eq(rateLib.ranToEnd({ until: 1000, exitAt: 400 }), false, "ended early");
  eq(rateLib.ranToEnd({ until: 1000, exitAt: 1500 }), true, "the exit came after the end");
});
test("backup: an entry the list can't take is left out, so the file still loads", () => {
  const all = { sites: [{ id: "a", domain: "localhost", enabled: true, schedule: null }, { id: "b", domain: "reddit.com", enabled: true, schedule: null }] };
  const got = backup.readBackup(backup.makeBackup(all));
  eq(got.sites.map((s) => s.domain), ["reddit.com"]);
});
test("insights: no block suggestion for a name the list can't take", () => {
  const cur = { days: 1, sites: [{ site: "localhost", kind: "distraction", secs: 7200, visits: 40 }, { site: "reddit.com", kind: "distraction", secs: 7200, visits: 40 }] };
  eq(suggestBlocks(cur, {}, []).map((s) => s.site), ["reddit.com"]);
});
test("backup: the review request's own data is never part of it", () => {
  const all = { sites: [], rate: { since: 1 }, helpedBlocks: 5, helpedFocus: true };
  eq(Object.keys(JSON.parse(backup.makeBackup(all))).sort(), ["app", "sites", "version"]);
});

// ---- the store name ----
const STORE_WORDS = { de: "Bildschirmzeit-Tracker", es: "Tiempo de pantalla", he: "חוסם אתרים", it: "Blocca siti web", pt_BR: "Controle de tempo de tela", ro: "Blocare site-uri", ru: "Экранное время", sv: "Blockera hemsidor", vi: "Chặn trang web", zh_CN: "网站屏蔽" };
test("store name: English starts with the words people search for, ends with Busted, and has no long dash", () => eq(messagesOf("en").extName.message, "Site Blocker: Daily Time Limits & Block YouTube Shorts - Busted"));
for (const [l, words] of Object.entries(STORE_WORDS)) test(`store name: ${l} starts with the search words and ends with Busted`, () => {
  const name = messagesOf(l).extName.message;
  ok(name.startsWith(words), `starts with "${words}": ${name}`);
  ok(/(?: - |[:：] ?)Busted$/.test(name), `ends with Busted: ${name}`);
  ok([...name].length <= 75, `at most 75 characters: ${[...name].length}`);
});

test("languages: exactly the 11 we ship", () => eq(languages, ALL));
for (const l of ALL) test(`languages: ${l} is complete, keeps every detail and fits`, () => {
  const en = messagesOf("en"), it = messagesOf(l), lang = it.locale.message;
  eq(lang, l.replace("_", "-"), "its own code");
  const plurals = pluralKeys(en);
  ok(plurals.length >= 4, "there are plurals");
  const base = Object.keys(en).filter((k) => !plurals.some((p) => k.startsWith(`${p}_`)));
  const want = [...base, ...plurals.flatMap((p) => formsOf(lang).map((f) => `${p}_${f}`))].sort();
  eq(Object.keys(it).sort().filter((k) => !want.includes(k)), [], "unknown messages");
  eq(want.filter((k) => !it[k]?.message?.trim()), [], "missing messages");
  for (const k of want) {
    const text = it[k].message, like = (en[k] || en[k.replace(/_[a-z]+$/, "_other")]).message;
    // A form used for a single number may write it as a word. Others must show it: Russian "one" is also 21 and 31.
    const used = (x) => [...new Set(x.match(/\$\d/g) || [])].sort();
    const exact = plurals.some((p) => k.startsWith(`${p}_`)) && usedOnce(lang, k.split("_").pop());
    if (exact) ok(used(text).every((x) => used(like).includes(x)), `${k}: only known details: ${text}`);
    else eq(used(text), used(like), `${k}: details`);
    ok(!/<\/?[a-z]/i.test(text), `${k}: no HTML`);
    ok(!/[\u2013\u2014]/.test(text), `${k}: no long dashes`);
    if (/^slice[A-Z]/.test(k)) ok([...text].length <= 15, `${k} fits its slice: ${text}`);
    if (k === "extDescription") ok([...text].length <= 132, `store summary is ${[...text].length} characters, at most 132`);
  }
  for (const k of ["days2", "days3"]) {
    const names = it[k].message.split(",");
    ok(names.length === 7 && new Set(names).size === 7 && names.every((x) => x.trim()), `${k}: 7 different day names: ${it[k].message}`);
  }
  // One small word at most; some languages need none.
  ok(/^[^{}]*(\{[^{}]+\}[^{}]*)?$/.test(it.wheelTitle.message), `wheel title: ${it.wheelTitle.message}`);
});
test("languages: every message the code asks for exists, and none is left over", () => {
  const en = messagesOf("en"), text = codeFiles.map(src).join("\n"), html = PAGES.map((f) => src(`${f}.html`)).join("\n"), manifest = src("manifest.json");
  const asked = new Set([...html.matchAll(/data-i18n(?:-[a-z]+)?="(\w+)"/g), ...manifest.matchAll(/__MSG_(\w+)__/g)].map((x) => x[1]));
  const quoted = new Set([...text.matchAll(/"(\w+)"/g)].map((x) => x[1]));
  eq([...asked].filter((k) => !en[k]), [], "missing in the pages");
  const direct = [...text.matchAll(/\b(tn?|rich)\("(\w+)"/g)];
  eq(direct.filter(([, f, k]) => !en[f === "tn" ? `${k}_other` : k]).map((x) => x[2]), [], "missing in the code");
  const plural = pluralKeys(en);
  const made = (k) => /^(locale$|mood(Calm|Watching|Annoyed|Furious)[12]$)/.test(k);
  eq(Object.keys(en).filter((k) => !asked.has(k) && !quoted.has(k) && !made(k) && !plural.some((p) => k.startsWith(`${p}_`) && quoted.has(p))), [], "never used");
});
test("languages: the English in the pages is the same as in the message file", () => {
  const en = messagesOf("en"), plain = (x) => x.replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
  for (const f of PAGES) {
    for (const [, key, body] of src(`${f}.html`).matchAll(/data-i18n="(\w+)"[^>]*>([^<]*)</g)) eq(plain(body), en[key].message.replace(/[{}]/g, ""), `${f}: ${key}`);
    for (const [tag] of src(`${f}.html`).matchAll(/<[^>]*data-i18n-[a-z]+="[^>]*>/g)) {
      for (const [, attr, key] of tag.matchAll(/data-i18n-([a-z]+)="(\w+)"/g)) eq((tag.match(new RegExp(`\\s${attr === "label" ? "aria-label" : attr}="([^"]*)"`)) || [])[1], en[key].message, `${f}: ${attr} ${key}`);
    }
  }
});
test("i18n: plurals follow the language's own rules", () => {
  const before = current;
  try {
    current = { locale: { message: "he" }, x_one: { message: "one" }, x_two: { message: "two" }, x_other: { message: "$1 many" } };
    eq([1, 2, 5].map((n) => i18n.tn("x", n)), ["one", "two", "\u20685\u2069 many"]);
    current = { locale: { message: "vi" }, x_other: { message: "$1 of $2" } };
    eq(i18n.tn("x", 1, 3, 1), "3 of 1", "one form, and its own details");
  } finally { current = before; }
});
test("i18n: in Hebrew, addresses and times are kept in one piece; other languages get them as they are", () => {
  const before = current;
  try {
    current = { locale: { message: "he" }, x: { message: "a $1 b $2" }, y_other: { message: "$1 c $2" } };
    eq(i18n.t("x", "a.com", "09:00"), "a \u2068a.com\u2069 b \u206809:00\u2069");
    eq(i18n.tn("y", 5, 5, "a.com"), "\u20685\u2069 c \u2068a.com\u2069");
    const node = { node: true };
    eq(i18n.rich("x", node, "z"), ["a ", node, " b ", "z", ""], "elements still go in the right place");
    current = { locale: { message: "de" }, x: { message: "a $1 b $2" } };
    eq(i18n.t("x", "a.com", "09:00"), "a a.com b 09:00");
  } finally { current = before; }
});
test("i18n: a 1-minute limit has its own wording", () => {
  for (const k of ["limitUsed", "limitUsedUntil", "limitUsedOf"]) ok(messagesOf("en")[`${k}_one`] && messagesOf("en")[`${k}_other`], `${k} has plural forms`);
});
test("every time is shown with 24 hours, whatever the computer uses", () => {
  eq(codeFiles.filter((f) => src(f).includes("toLocaleTimeString")), []);
  eq([shared.timeText(new Date(2026, 10, 2, 18, 5)), shared.timeText(new Date(2026, 10, 2, 0, 0))], ["18:05", "00:00"]);
});
// ---- Chrome and Firefox differences ----
const browserLib = await import("../extension/lib/browser.js").catch(() => ({}));
const asBrowser = (base, id, fn) => {
  const before = globalThis.chrome;
  globalThis.chrome = { ...before, runtime: { id, getURL: (path) => base + String(path).replace(/^\//, "") } };
  try { return fn(); } finally { globalThis.chrome = before; }
};
test("browser: Chrome keeps its icon cache and store, Firefox gets a letter icon and its own store", () => {
  ok(browserLib.faviconUrl, "lib/browser.js has faviconUrl");
  asBrowser("chrome-extension://abc/", "abc", () => {
    eq(browserLib.isFirefox(), false);
    eq(browserLib.faviconUrl("example.com"), "chrome-extension://abc/_favicon/?pageUrl=https%3A%2F%2Fexample.com&size=32");
    eq(browserLib.reviewUrl(), "https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg/reviews");
  });
  asBrowser("moz-extension://1234/", "busted@gotbusted.app", () => {
    eq(browserLib.isFirefox(), true);
    const icon = browserLib.faviconUrl("example.com");
    ok(icon.startsWith("data:image/svg+xml,"), "Firefox icon is a picture made on the spot");
    ok(decodeURIComponent(icon).includes(">E<"), "with the site's first letter");
    ok(decodeURIComponent(browserLib.faviconUrl("www.reddit.com/r/all")).includes(">R<"), "www. is skipped");
    ok(!/[<>"]/.test(decodeURIComponent(browserLib.faviconUrl("<b>\".com")).replace(/<svg[^]*?<text[^>]*>|<\/text><\/svg>/g, "")), "odd names can't add markup");
    eq(browserLib.reviewUrl(), "https://addons.mozilla.org/firefox/addon/busted%40gotbusted.app/reviews/");
  });
});
test("browser: rate.js uses the store of the browser it runs in", () => {
  asBrowser("moz-extension://1234/", "busted@gotbusted.app", () => ok(rateLib.reviewUrl().includes("addons.mozilla.org"), "Firefox review link"));
});
test("i18n: a missing message shows its name, so it can't go unnoticed", () => eq(i18n.t("doesNotExist"), "doesNotExist"));

test("block: a dot after the site name is still the same site", () => {
  ok(shared.hostMatches("youtube.com.", "youtube.com"), "youtube.com.");
  ok(shared.hostMatches("www.youtube.com.", "youtube.com"), "www.youtube.com.");
  ok(shared.hostMatches("m.youtube.com.", "youtube.com"), "a subdomain with a dot");
  ok(!shared.hostMatches("notyoutube.com.", "youtube.com"), "another site stays another site");
  ok(shared.urlMatches(new URL("https://youtube.com./shorts/abc"), { domain: "youtube.com", path: "/shorts" }), "a blocked part");
});
test("insights: host names that are also built-in object names can't break the records", () => {
  for (const name of ["constructor", "__proto__", "CONSTRUCTOR", "www.constructor"]) {
    eq(siteOf(name), "", `${name} is not tracked`);
    eq(kindOf(name, {}), "neutral", `${name} has a plain kind`);
  }
  eq(siteOf("constructor.com"), "constructor.com", "a real site with such a word is tracked");
  eq(siteOf("localhost"), "localhost", "one-word hosts still are");
});
test("insights: 'and N more' after today's time ranges is translated", () => {
  const before = current, spans = [[600, 626], [690, 717], [780, 808], [900, 905], [960, 962]];
  try {
    eq(spanText(spans), "10:00-10:26, 11:30-11:57, 13:00-13:28 +2 more", "English");
    for (const l of ALL.filter((x) => x !== "en")) {
      current = messagesOf(l);
      const text = spanText(spans);
      ok(!/more/.test(text) && text.includes("2"), `${l}: ${text}`);
    }
  } finally { current = before; }
});
test("list: a domain typed in its own alphabet is saved in the form browsers use", () => {
  eq(shared.parseTarget("müller.de"), { domain: "xn--mller-kva.de", path: "" }, "German");
  eq(shared.parseTarget("https://www.Яндекс.рф/search?q=1"), { domain: "xn--d1acpjx3f.xn--p1ai", path: "/search" }, "Russian, with the rest of an address");
  eq(shared.parseTarget("xn--mller-kva.de"), { domain: "xn--mller-kva.de", path: "" }, "already in that form");
  eq(shared.normalizeDomain("youtube.com"), "youtube.com", "plain names are unchanged");
  for (const bad of ["not a site", "a b.com", "http://", "exa mple.com", "-.com", "co..uk"]) eq(shared.normalizeDomain(bad), "", `refused: ${bad}`);
});
test("insights: what is older than 90 days, whether Insights is on or off", () => {
  const now = new Date(2026, 11, 3, 12), day = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return shared.todayKey(d); };
  const stored = { [`act:${day(0)}`]: {}, [`act:${day(89)}`]: {}, [`act:${day(90)}`]: {}, "act:2025-01-01": {}, sites: [], tries: { [day(1)]: { "a.com": 1 }, "2025-01-01": { "a.com": 2 } }, spins: { "a.com": now - 3600e3, "b.com": now - 3 * 86400e3 } };
  const { remove, set } = ins.cleanup(stored, now);
  eq(remove.sort(), ["act:2025-01-01", `act:${day(90)}`].sort(), "old days go, the last 90 stay, other keys are left alone");
  eq(set, { tries: { [day(1)]: { "a.com": 1 } }, spins: { "a.com": now - 3600e3 } }, "old tries and old spin times go");
  eq(ins.cleanup({ [`act:${day(0)}`]: {}, tries: { [day(1)]: {} } }, now), { remove: [], set: {} }, "nothing to do when nothing is old");
});
test("path: other spellings of a blocked part are the same part", () => {
  const part = { domain: "youtube.com", path: "/shorts" }, at = (p) => shared.urlMatches(new URL(`https://www.youtube.com${p}`), part);
  for (const p of ["/shorts", "/shorts/abc", "/SHORTS/abc", "/%73horts/abc", "//shorts/abc", "/shorts;x=1", "/shorts?x=1", "/shorts/"]) ok(at(p), `blocked: ${p}`);
  for (const p of ["/shortsbread", "/shorts-live", "/short", "/watch", "/x/shorts"]) ok(!at(p), `not blocked: ${p}`);
});
test("insights: a day with very many visits to one site doesn't invent hours in front of it", () => {
  const day = {};
  for (let i = 0; i < 48; i++) addSpan(day, "x.com", 480 + i * 5, 481 + i * 5); // 48 one-minute looks from 08:00
  addSpan(day, "x.com", 1380, 1381);                                             // and one at 23:00
  const spans = day.t["x.com"];
  ok(spans.length <= 48, `at most 48 ranges: ${spans.length}`);
  ok(spans.some(([a, b]) => a === 1380 && b === 1381), "the late look stands on its own");
  ok(spans.every(([a, b]) => b - a <= 20), `no range is stretched over the gap: ${JSON.stringify(spans.filter(([a, b]) => b - a > 20))}`);
});
test("blocked page: the busiest two hours can run past midnight", () => {
  const now = new Date(2026, 11, 3, 12), key = shared.todayKey(now);
  const days = { [key]: { s: { "x.com": 7200 }, t: { "x.com": [[1380, 1440], [0, 60]] } } };
  eq(ins.siteCharts({ days, since: now - 86400000, site: "x.com", key: "x.com", now }).hours.peak, 23, "23:00 to 01:00");
});
test("design: no coloured bar down the left side of Insights cards", () => {
  // The speech bubble's little arrow is drawn with two thin borders; that one is fine.
  const bars = src("dashboard/dashboard.css").split("\n").filter((l) => /border-left/.test(l) && !l.startsWith(".bubble::before"));
  eq(bars, [], "rules with a left border");
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`  ok    ${name}`); }
  catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
}
console.log(`\n${tests.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
