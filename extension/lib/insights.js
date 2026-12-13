// Insights: where browsing time goes. Pure functions, no browser APIs.
//
// One record per day, stored under "act:<YYYY-MM-DD>" in chrome.storage.local:
//   { s: { site: seconds }, v: { site: times opened }, h: { hour: [work, distraction, neutral] seconds },
//     t: { site: [[from, to], ...] } minutes of the day the site was in front }
// Only the site name is kept (for example "youtube.com"): never a full address, a page title or a search.

import { kindOf } from "./categories.js";
import { locale, t, tn } from "./i18n.js";
import { parseTarget, todayKey } from "./shared.js";

export const DAY_PREFIX = "act:";
export const KEEP_DAYS = 90;
const KIND_INDEX = { work: 0, distraction: 1, neutral: 2 };
const round1 = (n) => Math.round(n * 10) / 10;

/** The host a web address is counted under, without "www."; "" for anything that is not a web page. */
export function hostOf(url) {
  let u;
  try { u = new URL(url); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return "";
  return u.hostname.toLowerCase().replace(/^www\./, "");
}

/**
 * Does time count right now? state is Chrome's idle check: "active", "idle" (no keyboard or mouse for a
 * while) or "locked". Someone watching a video gives no input, so a tab that plays sound still counts.
 */
export function countable(state, audible) {
  return state === "active" || (state === "idle" && !!audible);
}

const MAX_STEP_SEC = 70;
/**
 * Seconds to count for a step, when checks run every `minutes` minutes. A step longer than a check could take
 * means the computer slept or Chrome was closed, so only a little of it counts. The first check can come 31 s late.
 */
export function stepSeconds(elapsed, minutes) {
  const longest = minutes > 1 ? minutes * 60 + 40 : MAX_STEP_SEC;
  return Math.max(0, elapsed <= longest ? elapsed : MAX_STEP_SEC);
}

/** The day, hour and minute of the day in which a step of `secs` seconds that ends at `end` started. */
export function stepStart(end, secs) {
  const t = new Date(end.getTime() - secs * 1000);
  return { day: todayKey(t), hour: t.getHours(), from: t.getHours() * 60 + t.getMinutes() + t.getSeconds() / 60 };
}

/** Add seconds spent on a site to a day record. */
export function addTime(day, site, kind, secs, hour) {
  day.s ||= {};
  day.s[site] = round1((day.s[site] || 0) + secs);
  day.h ||= {};
  const row = day.h[hour] || [0, 0, 0];
  row[KIND_INDEX[kind]] = round1(row[KIND_INDEX[kind]] + secs);
  day.h[hour] = row;
  return day;
}

/** Count one more time a site was opened or switched to. */
export function addVisit(day, site) {
  day.v ||= {};
  day.v[site] = (day.v[site] || 0) + 1;
  return day;
}

const MAX_SPANS = 48;
const hh = (h) => `${String(h % 24).padStart(2, "0")}:00`;

/**
 * Note that a site was in front from minute `from` to minute `to` of the day (fractions allowed).
 * A range that starts within a minute of the previous one's end joins it.
 */
export function addSpan(day, site, from, to) {
  const a = Math.max(0, Math.floor(from));
  const b = Math.min(1440, Math.ceil(to));
  if (b <= a) return day;
  day.t ||= {};
  const list = (day.t[site] ||= []);
  const last = list[list.length - 1];
  if (last && a <= last[1] + 1) { last[1] = Math.max(last[1], b); return day; }
  if (list.length >= MAX_SPANS) {
    // Full: join the two ranges that are closest together, so no range is stretched over hours away from the site.
    let k = 1;
    for (let i = 2; i < list.length; i++) if (list[i][0] - list[i - 1][1] < list[k][0] - list[k - 1][1]) k = i;
    list[k - 1][1] = list[k][1];
    list.splice(k, 1);
  }
  list.push([a, b]);
  return day;
}

/** Minutes each site was in front in each hour of the day, over a period: { site: [24 numbers] }. */
export function siteHours(days, keys) {
  const out = {};
  for (const key of keys) {
    for (const [site, spans] of Object.entries(days[key]?.t || {})) {
      const row = (out[site] ||= new Array(24).fill(0));
      for (const [a, b] of spans) {
        for (let h = Math.floor(a / 60); h * 60 < b && h < 24; h++) row[h] += Math.min(b, h * 60 + 60) - Math.max(a, h * 60);
      }
    }
  }
  return out;
}

/** The shortest stretch of 1 to 3 hours that holds at least 75% of the use, or null when use is spread out. */
export function peakWindow(hours) {
  const total = hours.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  for (let len = 1; len <= 3; len++) {
    let best = 0, start = 0;
    for (let h = 0; h < 24; h++) {
      let w = 0;
      for (let i = 0; i < len; i++) w += hours[(h + i) % 24];
      if (w > best) { best = w; start = h; }
    }
    if (best / total >= 0.75) return { start: hh(start), end: hh(start + len), share: Math.round((best / total) * 100) / 100 };
  }
  return null;
}

const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Today's ranges as text: the three longest, in time order, then how many more. */
export function spanText(spans = []) {
  const top = [...spans].sort((x, y) => (y[1] - y[0]) - (x[1] - x[0])).slice(0, 3).sort((x, y) => x[0] - y[0]);
  const more = spans.length - top.length;
  return top.map(([a, b]) => `${hm(a)}-${hm(b)}`).join(", ") + (more > 0 ? ` ${t("moreCount", more)}` : "");
}

/** The last n day keys, oldest first, ending with today. */
export function lastDays(n, now = new Date()) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(todayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 12)));
  return out;
}

/**
 * Add up a period.
 * days = { dayKey: record }, keys = the day keys of the period, overrides = { site: kind } chosen by the user.
 */
export function summarize(days, keys, overrides = {}) {
  const byKind = { work: 0, distraction: 0, neutral: 0 };
  const sites = {};
  const hours = new Array(24).fill(0);
  const perDay = [];
  let withData = 0;

  for (const key of keys) {
    const rec = days[key] || {};
    const row = { key, work: 0, distraction: 0, neutral: 0 };
    for (const [site, secs] of Object.entries(rec.s || {})) {
      const kind = kindOf(site, overrides);
      row[kind] += secs;
      (sites[site] ||= { site, secs: 0, visits: 0, kind }).secs += secs;
    }
    for (const [site, n] of Object.entries(rec.v || {})) {
      (sites[site] ||= { site, secs: 0, visits: 0, kind: kindOf(site, overrides) }).visits += n;
    }
    for (const [hour, r] of Object.entries(rec.h || {})) hours[hour] += r[KIND_INDEX.distraction];
    for (const k of Object.keys(byKind)) { row[k] = round1(row[k]); byKind[k] = round1(byKind[k] + row[k]); }
    if (row.work + row.distraction + row.neutral > 0) withData++;
    perDay.push(row);
  }

  const list = Object.values(sites).map((s) => ({ ...s, secs: round1(s.secs) })).sort((a, b) => b.secs - a.secs);
  return { total: round1(byKind.work + byKind.distraction + byKind.neutral), byKind, days: withData, sites: list, perDay, hours: hours.map(round1) };
}

/** A daily limit, in minutes, clearly below what the site takes now. */
export function suggestLimit(avgMinutes) {
  const steps = [15, 30, 45, 60, 90, 120, 180];
  return steps.filter((s) => s <= avgMinutes * 0.65).pop() || steps[0];
}

export const MOOD_LEVEL = { calm: 0, watching: 1, annoyed: 2, furious: 3 };
/** What Hoot says in each mood: [short line, follow-up]. */
export const moodLines = (m) => [1, 2].map((n) => t(`mood${m[0].toUpperCase()}${m.slice(1)}${n}`));

/** The toolbar badge color for each mood: green while it is fine, red when it is not. */
export const BADGE_COLOR = { calm: "#3ddc97", watching: "#7c5cff", annoyed: "#ff5c8a", furious: "#ff3b5c" };

/** Today's distraction time in the 4 characters a toolbar badge fits: "25m", "1h40", "2h", "12h". */
export function badgeText(secs) {
  const m = Math.floor(secs / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h >= 10 || !r) return `${h}h`;
  return `${h}h${String(r).padStart(2, "0")}`;
}

/** Hoot's mood from today's time on distracting sites. */
export function mood(distractionSecs) {
  const m = distractionSecs / 60;
  return m < 30 ? "calm" : m < 90 ? "watching" : m < 180 ? "annoyed" : "furious";
}

/** 35 -> "35%", written the way the language does */
export const percent = (n) => (n / 100).toLocaleString(locale(), { style: "percent" });

/** 7500 -> "2h 5m" */
export function fmt(secs) {
  if (secs <= 0) return t("durMin", 0);
  if (secs < 60) return t("durLess");
  const m = Math.round(secs / 60);
  if (m < 60) return t("durMin", m);
  return m % 60 ? t("durHourMin", Math.floor(m / 60), m % 60) : t("durHour", m / 60);
}


/**
 * What stands out in a period, as short cards: { id, tone: "good" | "bad" | "info", title, text }.
 * cur, prev = summarize() of this period and the one before it (prev may be null).
 * What to do about it is in suggestBlocks().
 */
export function insights(cur, prev) {
  if (cur.total < 600) {
    return [{ id: "empty", tone: "info", title: t("cardEmpty"), text: t("cardEmptyText") }];
  }
  const out = [];
  const days = Math.max(1, cur.days);
  const dis = cur.byKind.distraction;

  if (prev && prev.byKind.distraction >= 600) {
    const change = (dis - prev.byKind.distraction) / prev.byKind.distraction;
    if (Math.abs(change) >= 0.1) {
      const pct = Math.round(Math.abs(change) * 100);
      out.push(change > 0
        ? { id: "trend", tone: "bad", title: t("cardMore"), text: t("cardMoreText", percent(pct), fmt(dis), fmt(prev.byKind.distraction)) }
        : { id: "trend", tone: "good", title: t("cardLess"), text: t("cardLessText", percent(pct), fmt(dis), fmt(prev.byKind.distraction)) });
    }
  }

  const top = cur.sites.find((s) => s.kind === "distraction");
  if (top && top.secs / days >= 20 * 60) {
    out.push({ id: "top", tone: "bad", site: top.site, title: t("cardTop", top.site), text: t("cardTopText", top.site, fmt(top.secs / days), fmt(top.secs)) });
  }

  // The two hours in a row with the most distraction, wrapping past midnight.
  const totalHours = cur.hours.reduce((a, b) => a + b, 0);
  if (totalHours >= 1800) {
    let best = 0, start = 0;
    for (let h = 0; h < 24; h++) {
      const w = cur.hours[h] + cur.hours[(h + 1) % 24];
      if (w > best) { best = w; start = h; }
    }
    const share = best / totalHours;
    if (share >= 0.35) {
      out.push({ id: "peak", tone: "info", title: t("cardPeak"), text: t("cardPeakText", hh(start), hh(start + 2), percent(Math.round(share * 100))) });
    }
  }

  const opened = [...cur.sites].sort((a, b) => b.visits - a.visits)[0];
  if (opened && opened.visits / days >= 15) {
    out.push({ id: "opens", tone: "info", title: t("cardOpens"), text: tn("cardOpensText", opened.visits, opened.site, opened.visits, Math.round(opened.visits / days)) });
  }

  if (cur.byKind.work >= cur.total * 0.5) {
    out.push({ id: "split", tone: "good", title: t("cardWork"), text: t("cardWorkText", fmt(cur.byKind.work), percent(Math.round(cur.byKind.work / cur.total * 100))) });
  }
  return out;
}

/**
 * Blocks worth adding, one per distracting site that is not on the block list yet, biggest first, at most 4.
 * Each is { site, title, text, actions: [first choice, alternative] }, with actions of the form
 * { type: "block" | "limit" | "schedule", site, minutes?, start?, end? }.
 * cur = summarize() of the period, hours = siteHours() of the same period, managed = sites already on the list.
 */
export function suggestBlocks(cur, hours, managed = []) {
  const days = Math.max(1, cur.days);
  const out = [];
  for (const s of cur.sites) {
    if (s.kind !== "distraction" || managed.includes(s.site) || !parseTarget(s.site)) continue;
    const perDay = s.secs / days;
    const opens = s.visits / days;
    const block = { type: "block", site: s.site };
    const limit = { type: "limit", site: s.site, minutes: suggestLimit(perDay / 60) };
    const win = hours[s.site] ? peakWindow(hours[s.site]) : null;
    if (opens >= 10 && s.visits && s.secs / s.visits <= 180) {
      out.push({ site: s.site, title: t("suggCheck"), text: tn("suggCheckText", Math.round(opens), s.site, Math.round(opens), fmt(s.secs / s.visits), fmt(perDay)), actions: [block, limit] });
    } else if (win && perDay >= 15 * 60) {
      out.push({ site: s.site, title: t("suggHours", `${win.start}-${win.end}`), text: t("suggHoursText", s.site, fmt(perDay), percent(Math.round(win.share * 100)), win.start, win.end), actions: [{ type: "schedule", site: s.site, start: win.start, end: win.end }, limit] });
    } else if (perDay >= 30 * 60) {
      out.push({ site: s.site, title: t("perDay", fmt(perDay)), text: t("suggSpreadText", s.site, fmt(perDay)), actions: [limit, block] });
    }
    if (out.length === 4) break;
  }
  return out;
}

/**
 * What in storage is too old to keep: day records and tries older than KEEP_DAYS, and wheel spin times
 * older than a day. Returns the keys to remove and the values to write. Run once a day, Insights on or off.
 */
export function cleanup(stored, now = new Date()) {
  const keep = new Set(lastDays(KEEP_DAYS, now));
  const remove = Object.keys(stored).filter((k) => k.startsWith(DAY_PREFIX) && !keep.has(k.slice(DAY_PREFIX.length)));
  const set = {};
  const trimmed = (map, ok) => {
    const left = Object.fromEntries(Object.entries(map || {}).filter(ok));
    return Object.keys(left).length === Object.keys(map || {}).length ? null : left;
  };
  const tries = trimmed(stored.tries, ([day]) => keep.has(day));
  if (tries) set.tries = tries;
  const spins = trimmed(stored.spins, ([, at]) => now - at < 86400000);
  if (spins) set.spins = spins;
  return { remove, set };
}

/** The Insights setting once it is on. It keeps the first day it was turned on. */
export function turnOn(prev = {}, now = Date.now()) {
  return { on: true, since: prev.since || now };
}

// Tries to open a blocked site, per day, saved only while Insights is on: { "<YYYY-MM-DD>": { entry: n } }
/** Count one more try today, and drop the days that are older than we keep. */
export function addTry(tries, entry, now = new Date()) {
  const keep = new Set(lastDays(KEEP_DAYS, now));
  const out = Object.fromEntries(Object.entries(tries || {}).filter(([d]) => keep.has(d)));
  const key = todayKey(now);
  out[key] = { ...out[key], [entry]: (out[key]?.[entry] || 0) + 1 };
  return out;
}

const sum = (list) => list.reduce((a, b) => a + (b || 0), 0);

/**
 * The charts on the blocked page, for the last 7 days. `site` is the name time is saved under, `key` the list entry.
 * A day before anything was saved is null (unknown), not 0. Times are in minutes.
 */
export function siteCharts({ days, tries = {}, since, site, key, now = new Date() }) {
  const keys = lastDays(7, now), before = lastDays(14, now).slice(0, 7);
  const first = todayKey(new Date(since)), firstTry = Object.keys(tries).sort()[0] || todayKey(now);
  const minutes = (d) => Math.round((days[d]?.s?.[site] || 0) / 60);
  const time = keys.map((d) => (d < first ? null : minutes(d)));
  const hours = (siteHours(days, keys)[site] || new Array(24).fill(0)).map(Math.round);
  let peak = null, best = 0;
  for (let h = 0; h < 24; h++) if (hours[h] + hours[(h + 1) % 24] > best) { best = hours[h] + hours[(h + 1) % 24]; peak = h; }
  const tried = keys.map((d) => (d < firstTry ? null : tries[d]?.[key] || 0));
  return {
    keys,
    time: { values: time, total: sum(time), change: before[0] >= first ? sum(time) - sum(before.map(minutes)) : null },
    tries: { values: tried, total: sum(tried) },
    hours: { values: hours, peak },
  };
}

/** The top of a chart: a round number at or above the tallest bar. */
export function niceMax(values, unit) {
  const top = Math.max(0, ...values.map((v) => v || 0));
  const steps = unit === "min" ? [5, 10, 15, 30, 60, 90, 120, 180, 240, 360, 480, 720, 1440] : [5, 10, 20, 50, 100, 200, 500, 1000];
  return steps.find((s) => s >= top) || top;
}
