// Save the block list and settings to a file, and read one back. Pure functions, no browser APIs.
// Activity (Insights, tries, used minutes, passes, spins), the lock and a running focus session are never part of it.

import { KINDS } from "./categories.js";
import { t } from "./i18n.js";
import { MAX_MORE_WINDOWS, normalizeDomain, parseTarget, siteKey } from "./shared.js";

const VERSION = 1;
const MAX_ITEMS = 2000;
export const MAX_BACKUP_BYTES = 1_000_000;

const pickSchedule = ({ days, start, end, more }) => ({ days, start, end, ...(more?.length ? { more: more.map((w) => ({ start: w.start, end: w.end })) } : {}) });

/** The text of a backup file. `all` is everything in storage; only the list and settings are taken from it. */
export function makeBackup(all) {
  // A site names its group by the group's place in the `groups` list: ids are made new when a file is loaded.
  const ids = (all.groups || []).map((g) => g.id);
  const groups = (all.groups || []).map((g) => ({ name: g.name, enabled: g.enabled !== false, schedule: g.schedule ? pickSchedule(g.schedule) : null }));
  // An entry the list could not take (an old one such as "localhost") is left out, so the file can always be loaded back.
  const sites = (all.sites || []).filter((s) => parseTarget(siteKey(s))).map((s) => ({
    domain: s.domain, ...(s.path ? { path: s.path } : {}), enabled: s.enabled,
    schedule: s.schedule ? pickSchedule(s.schedule) : null, ...(s.limit ? { limit: s.limit } : {}),
    ...(ids.includes(s.group) ? { group: ids.indexOf(s.group) } : {}),
  }));
  const settings = Object.fromEntries(["focusAllow", "focusPrefs", "siteKinds"].filter((k) => all[k]).map((k) => [k, all[k]]));
  return JSON.stringify({ app: "busted", version: VERSION, sites, ...(groups.length ? { groups } : {}), ...settings }, null, 2);
}

const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const isWindow = (w) => isObject(w) && [w.start, w.end].every((t) => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
const isSchedule = (s) => isWindow(s) && Array.isArray(s.days) && s.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  && (s.more === undefined || (Array.isArray(s.more) && s.more.length <= MAX_MORE_WINDOWS && s.more.every(isWindow)));

export const MAX_GROUPS = 20;
export const MAX_GROUP_NAME = 30;
const cleanSchedule = (sch) => (sch ? pickSchedule({ ...sch, days: [...new Set(sch.days)] }) : null);

/** A clean group, or null if anything in it is wrong. */
function readGroup(g) {
  if (!isObject(g) || typeof g.name !== "string" || !g.name.trim() || (g.schedule && !isSchedule(g.schedule))) return null;
  return { id: crypto.randomUUID(), name: g.name.trim().slice(0, MAX_GROUP_NAME), enabled: g.enabled !== false, schedule: cleanSchedule(g.schedule) };
}

/** A clean list entry, or null if anything in it is wrong. `groups` are the file's groups, already read. */
function readSite(s, groups) {
  if (!isObject(s) || typeof s.domain !== "string" || (s.path !== undefined && typeof s.path !== "string")) return null;
  const t = parseTarget(s.domain + (s.path || ""));
  if (!t || (s.schedule && !isSchedule(s.schedule))) return null;
  if (s.limit !== undefined && !(Number.isInteger(s.limit) && s.limit >= 1 && s.limit <= 600)) return null;
  if (s.group !== undefined && !(Number.isInteger(s.group) && groups[s.group])) return null;
  return {
    id: crypto.randomUUID(), domain: t.domain, ...(t.path ? { path: t.path } : {}), enabled: s.enabled !== false,
    schedule: cleanSchedule(s.schedule), ...(s.limit ? { limit: s.limit } : {}),
    ...(s.group !== undefined ? { group: groups[s.group].id } : {}),
  };
}

/**
 * Read a backup file: { sites, groups, focusAllow?, focusPrefs?, siteKinds? }, ready to be stored.
 * Throws an Error with a message for the user. One bad entry refuses the whole file, so a list is never half loaded.
 */
export function readBackup(text) {
  let file = null;
  try { file = JSON.parse(text); } catch { /* not JSON */ }
  if (!isObject(file) || file.app !== "busted" || !Array.isArray(file.sites) || !Number.isInteger(file.version)) throw new Error(t("backupWrong"));
  if (file.version > VERSION) throw new Error(t("backupNewer"));
  // Groups are always part of what is stored, so loading a file without any clears the ones that were there.
  if (file.groups !== undefined && !Array.isArray(file.groups)) throw new Error(t("backupBadSite"));
  const groups = (file.groups || []).slice(0, MAX_GROUPS + 1).map(readGroup);
  if (groups.length > MAX_GROUPS || groups.includes(null)) throw new Error(t("backupBadSite"));
  const read = file.sites.slice(0, MAX_ITEMS + 1).map((s) => readSite(s, groups));
  if (read.length > MAX_ITEMS || read.includes(null)) throw new Error(t("backupBadSite"));
  const out = { sites: [...new Map(read.map((s) => [siteKey(s), s]).reverse()).values()].reverse(), groups };

  if (Array.isArray(file.focusAllow)) {
    const hosts = file.focusAllow.slice(0, MAX_ITEMS).map((d) => (d === "localhost" ? d : typeof d === "string" ? normalizeDomain(d) : ""));
    out.focusAllow = [...new Set(hosts.filter(Boolean))];
  }
  const p = file.focusPrefs;
  if (isObject(p) && Number.isInteger(p.minutes) && p.minutes >= 1 && p.minutes <= 180 && ["list", "all"].includes(p.mode)) out.focusPrefs = { minutes: p.minutes, mode: p.mode };
  if (isObject(file.siteKinds)) {
    const kinds = Object.entries(file.siteKinds).slice(0, MAX_ITEMS).filter(([d, kind]) => normalizeDomain(d) === d && KINDS.includes(kind));
    out.siteKinds = Object.fromEntries(kinds);
  }
  return out;
}
