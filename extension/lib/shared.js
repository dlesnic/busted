// Shared helpers used by background, popup and blocked page.
import { dayName, t } from "./i18n.js";

/** "https://www.YouTube.com/watch?v=1" -> "youtube.com" ; returns "" if invalid */
export function normalizeDomain(input) {
  let s = String(input || "").trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^[a-z]+:\/\//, ""); // protocol
  s = s.split(/[/?#]/)[0];           // path, query, hash
  s = s.split("@").pop();            // credentials
  s = s.replace(/:\d+$/, "");        // port
  s = s.replace(/^www\./, "");
  s = s.replace(/\.$/, "");
  // A name in its own alphabet ("müller.de") is saved the way browsers send it ("xn--mller-kva.de").
  if (/[^\x00-\x7f]/.test(s)) { try { s = new URL(`http://${s}`).hostname; } catch { return ""; } }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) || /(^|\.)-|-(\.|$)/.test(s)) return "";
  return s;
}

/**
 * What a list entry blocks: a whole site, or one part of it.
 * "youtube.com/Shorts/" -> { domain: "youtube.com", path: "/shorts" } ; null if invalid
 */
export function parseTarget(input) {
  const raw = String(input || "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "");
  const domain = normalizeDomain(raw);
  if (!domain) return null;
  const slash = raw.split(/[?#]/)[0].indexOf("/");
  const path = slash < 0 ? "" : raw.split(/[?#]/)[0].slice(slash).replace(/\/+$/, "");
  if (path && !/^(\/[a-z0-9._~%@+-]+)+$/.test(path)) return null;
  return { domain, path };
}

/** "youtube.com" or "youtube.com/shorts": the name of a list entry everywhere (rules, passes, stats). */
export const siteKey = (s) => s.domain + (s.path || "");

/** "09:30" -> 570 */
export function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
}

/** A schedule can have this many windows besides its first one. */
export const MAX_MORE_WINDOWS = 5;

/** Every time window of a schedule: its own start and end, then any extra ones. */
export const scheduleWindows = (sch) => [{ start: sch.start, end: sch.end }, ...(sch.more || [])];

/**
 * Is a site's block active at `now`?
 * site.schedule = null  -> always blocked
 * site.schedule = { days: [0..6], start: "09:00", end: "17:00", more?: [{ start, end }] }
 * If start > end the window wraps past midnight (e.g. 22:00 -> 02:00);
 * the after-midnight part belongs to the previous day.
 */
export function isActive(site, now = new Date()) {
  if (!site.enabled) return false;
  const sch = site.schedule;
  if (!sch) return true;
  return scheduleWindows(sch).some((w) => windowActive(sch.days || [], w, now));
}

function windowActive(days, w, now) {
  const start = toMinutes(w.start);
  const end = toMinutes(w.end);
  const cur = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const yesterday = (today + 6) % 7;

  if (start === end) return days.includes(today); // whole day
  if (start < end) return days.includes(today) && cur >= start && cur < end;
  // overnight window
  return (days.includes(today) && cur >= start) || (days.includes(yesterday) && cur < end);
}

/** When the schedule window that is active now ends (a Date), or null if it isn't active or never ends. */
export function scheduleEnd(site, now = new Date()) {
  if (!site.schedule || !isActive(site, now)) return null;
  const times = [0, ...scheduleWindows(site.schedule).flatMap((w) => [toMinutes(w.start), toMinutes(w.end)])].sort((a, b) => a - b);
  for (let d = 0; d <= 8; d++) {
    for (const m of times) {
      const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, 0, m);
      if (t > now && !isActive(site, t)) return t;
    }
  }
  return null;
}

/** "18:05", with 24 hours everywhere, like the schedules. */
export const timeText = (date) => [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");

/** Does hostname belong to domain (exact or subdomain)? */
export function hostMatches(hostname, domain) {
  // "youtube.com." with a dot at the end is the same site, and browsers open it.
  const h = hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  return h === domain || h.endsWith("." + domain);
}

export function describeSchedule(sch) {
  if (!sch) return t("dayAlways");
  const days = [...(sch.days || [])].sort();
  let d;
  const key = days.join(",");
  if (key === "0,1,2,3,4,5,6") d = t("dayEvery");
  else if (key === "1,2,3,4,5") d = t("dayWeekdays");
  else if (key === "0,6") d = t("dayWeekends");
  else if (days.length === 0) d = t("dayNone");
  else d = days.map((i) => dayName(i)).join(" ");
  const windows = scheduleWindows(sch);
  const time = windows.some((w) => w.start === w.end) ? t("dayAllDay") : windows.map((w) => `${w.start}-${w.end}`).join(", ");
  return t("schedule", d, time);
}

export function todayKey(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Does a URL (a URL object) fall under a list entry? A path entry covers the path and everything below it. */
export function urlMatches(u, site) {
  if (!hostMatches(u.hostname, site.domain)) return false;
  if (!site.path) return true;
  // The same part can be written in other ways: "/%73horts", "//shorts", "/shorts;x".
  let p = u.pathname;
  try { p = decodeURIComponent(p); } catch { /* not valid encoding: compare it as it is */ }
  p = p.toLowerCase().replace(/\/{2,}/g, "/");
  if (!p.startsWith(site.path)) return false;
  // What follows must end the name: "/shorts/x" and "/shorts;x" are the part, "/shortsbread" and "/shorts-live" are not.
  return !/[a-z0-9_.%-]/.test(p.charAt(site.path.length));
}

/**
 * Groups: one rule shared by several sites. groups = [{ id, name, enabled, schedule, closed? }], and a site in a
 * group has site.group = the group's id. A group is always on (schedule null) or has hours; it has no daily limit.
 *
 * The site as the rest of Busted should see it: with its group's hours, and paused when the group is paused.
 * A site in no group, or whose group is gone, is returned as it is.
 */
export function effective(site, groups = []) {
  const g = site.group ? groups.find((x) => x.id === site.group) : null;
  if (!g) return site;
  const { limit, ...rest } = site;
  return { ...rest, schedule: g.schedule || null, enabled: !!site.enabled && g.enabled !== false };
}
export const applyGroups = (sites, groups) => sites.map((s) => effective(s, groups));

// --- state: { sites, groups, passes, usage, focus, allow } as read by loadState() ---
export const STATE_KEYS = ["sites", "groups", "passes", "usage", "focus", "focusAllow", "lock"];

/**
 * `sites` come with their group's rule applied, ready for every check. The popup edits the list, so it asks for
 * the sites as stored (`stored` = true) and applies the groups itself where it shows a status.
 */
export async function loadState(stored = false) {
  const s = await chrome.storage.local.get(STATE_KEYS);
  const groups = s.groups || [];
  return {
    sites: stored ? s.sites || [] : applyGroups(s.sites || [], groups), groups,
    passes: s.passes || {}, usage: s.usage || {}, focus: s.focus || null, allow: s.focusAllow || [], lock: s.lock,
  };
}

/** focus = { until: timestamp, mode: "list" | "all", exitAt?: timestamp of a requested early end } */
export const FOCUS_EXIT_WAIT_SEC = 60;
export const focusEnd = (focus) => Math.min(focus.until, focus.exitAt || Infinity);
export const focusActive = (focus, now = new Date()) => !!focus && focusEnd(focus) > now.getTime();

/** Seconds of today's allowance already spent on a daily-limit site. usage = { key: "2026-01-31", secs: { siteKey: n } } */
export function usedSeconds(site, usage, now = new Date()) {
  return usage && usage.key === todayKey(now) ? (usage.secs || {})[siteKey(site)] || 0 : 0;
}

/** Seconds left today on a daily-limit site (site.limit is minutes a day). */
export function limitLeft(site, usage, now = new Date()) {
  return Math.max(0, site.limit * 60 - usedSeconds(site, usage, now));
}

/** When a used-up daily limit stops blocking: at midnight, or at the end of its hours if that comes first. */
export function limitEnd(site, now = new Date()) {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const end = scheduleEnd(site, now);
  return end && end < midnight ? end : midnight;
}

/**
 * One word for where a list entry stands right now:
 * "focus" (blocked by a focus session), "paused", "pass" (wheel pass running),
 * "limit" (daily limit not used up yet), "idle" (outside its schedule) or "blocked".
 * With both a limit and a schedule, the limit works during those hours and the site is open outside them.
 */
export function siteStatus(site, st, now = new Date()) {
  const pass = (st.passes[siteKey(site)] || 0) > now.getTime();
  if (focusActive(st.focus, now) && st.focus.mode === "list") return pass ? "pass" : "focus";
  if (!site.enabled) return "paused";
  if (!isActive(site, now)) return "idle";
  if (site.limit && limitLeft(site, st.usage, now) > 0) return "limit";
  return pass ? "pass" : "blocked";
}

export const siteBlocked = (site, st, now = new Date()) => ["focus", "blocked"].includes(siteStatus(site, st, now));

/** Sites that stay open during a block-everything session: the allowed ones, plus any with a running wheel pass. */
export const focusOpenHosts = (st, now = new Date()) =>
  [...new Set([...st.allow, ...Object.keys(st.passes).filter((k) => st.passes[k] > now.getTime() && !k.includes("/"))])];

/**
 * Does anything need a check every minute? An enabled daily limit (its time is counted in steps of a minute),
 * a focus session or a running pass. Schedules don't: an alarm wakes the worker when one starts or ends
 * (see nextScheduleChange). Sites that are always blocked don't either: Chrome's own rules block them.
 */
export const needsTick = (st, now = new Date()) =>
  focusActive(st.focus, now) ||
  Object.values(st.passes).some((t) => t > now.getTime()) ||
  st.sites.some((s) => s.enabled && !!s.limit);

/** When the next schedule on the list starts or ends (a Date), or null if none will. Limit entries are left out: they tick anyway. */
export function nextScheduleChange(st, now = new Date()) {
  let next = null;
  for (const site of st.sites) {
    if (!site.enabled || !site.schedule || site.limit) continue;
    const was = isActive(site, now);
    const times = [...new Set([0, ...scheduleWindows(site.schedule).flatMap((w) => [toMinutes(w.start), toMinutes(w.end)])])].sort((a, b) => a - b);
    search: for (let d = 0; d <= 8; d++) {
      for (const m of times) {
        const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, 0, m);
        if (t > now && isActive(site, t) !== was) { if (!next || t < next) next = t; break search; }
      }
    }
  }
  return next;
}

/**
 * Minutes between checks: 1 while a limit, focus session or pass needs it, 5 while only Insights is `counting` a page someone is looking at, 0 for none.
 * Changing site, tab or window always counts at once, so this is only for long stays on one page.
 */
export const tickMinutes = (st, counting, now = new Date()) => (needsTick(st, now) ? 1 : counting ? 5 : 0);

/**
 * Why `name` (a list entry, or a bare host during a block-everything session) is blocked now:
 * { kind: "focus" | "limit" | "schedule" | "always", entry }, or null if it isn't blocked.
 */
export function blockReason(name, st, now = new Date()) {
  const entry = st.sites.find((s) => siteKey(s) === name) || null;
  if (focusActive(st.focus, now)) return { kind: "focus", entry };
  if (!entry || siteStatus(entry, st, now) !== "blocked") return null;
  return { kind: entry.limit ? "limit" : entry.schedule ? "schedule" : "always", entry };
}

/** List entries blocked right now. */
export function blockedNow(st, now = new Date()) {
  return st.sites.filter((s) => siteBlocked(s, st, now));
}

/**
 * Is this address blocked right now? Returns the name to show on the blocked
 * page (a list entry, or the bare host during a block-everything focus session), or null.
 */
export function findBlock(url, st, now = new Date()) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const hit = st.sites.find((s) => siteBlocked(s, st, now) && urlMatches(u, s));
  if (hit) return siteKey(hit);
  if (focusActive(st.focus, now) && st.focus.mode === "all" && !focusOpenHosts(st, now).some((a) => hostMatches(u.hostname, a))) {
    return u.hostname.toLowerCase().replace(/^www\./, "");
  }
  return null;
}
