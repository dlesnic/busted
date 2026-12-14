// The Insights page. Everything shown here is read from chrome.storage.local in this browser.
import { KINDS, kindLabel, kindOf } from "../lib/categories.js";
import { DAY_PREFIX, fmt, insights, lastDays, mood, moodLines, peakWindow, percent, siteHours, spanText, suggestBlocks, summarize, turnOn } from "../lib/insights.js";
import { PRESET_ICON } from "../lib/presets.js";
import { faviconUrl as browserIcon } from "../lib/browser.js";
import { dayName, locale, localize, t, tn } from "../lib/i18n.js";
import { changesLocked } from "../lib/lock.js";
import { rememberFocus } from "../lib/focus.js";
import { mirrorPressed } from "../lib/pressed.js";
mirrorPressed();
import { applyGroups, describeSchedule, focusActive, parseTarget, scheduleWindows, todayKey } from "../lib/shared.js";

localize();
const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const SHOW_SITES = 12;

let range = 7;          // days shown: 1, 7 or 30
let showAll = false;    // the whole site list, not just the top ones
let data = { days: {}, kinds: {}, settings: {}, sites: [], focus: null, lock: null };

async function load() {
  const all = await chrome.storage.local.get(null);
  data = {
    days: Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(DAY_PREFIX)).map(([k, v]) => [k.slice(DAY_PREFIX.length), v])),
    kinds: all.siteKinds || {},
    settings: all.insights || {},
    sites: applyGroups(all.sites || [], all.groups || []), // each with its group's hours
    focus: all.focus || null,
    lock: all.lock || null,
  };
  render();
}

const faviconUrl = (site) => PRESET_ICON[site] || browserIcon(site);

const pct = (part, whole) => (whole > 0 ? t("ofYourTime", percent(Math.round((part / whole) * 100))) : "");

function render() {
  const back = rememberFocus(document.body, ".site-row, .card, .sugg");
  draw();
  back();
}
function draw() {
  const started = !!data.settings.since;       // Insights were turned on at some point
  $("#off").hidden = started;
  $("#board").hidden = !started;
  $("#foot").hidden = !started;
  $("#range").hidden = !started;
  if (started) renderBoard();
  document.body.dataset.ready = "1";
}

function renderBoard() {
  const now = new Date();
  const keys = lastDays(range, now);
  const before = lastDays(range * 2, now).slice(0, range);
  const cur = summarize(data.days, keys, data.kinds);
  const prev = summarize(data.days, before, data.kinds);
  const today = summarize(data.days, [todayKey(now)], data.kinds);

  for (const b of $("#range").children) b.classList.toggle("on", +b.dataset.range === range);

  // Hoot reacts to today, whatever period is shown.
  const m = mood(today.byKind.distraction), [line, more] = moodLines(m);
  $("#hoot").className = `mood-${m}`;
  $("#mood-line").textContent = data.settings.on ? line : t("insOffMood");
  $("#mood-sub").textContent = data.settings.on ? t("moodToday", fmt(today.byKind.distraction), more) : t("moodOff");

  $("#k-total").textContent = fmt(cur.total);
  $("#k-work").textContent = fmt(cur.byKind.work);
  $("#k-distraction").textContent = fmt(cur.byKind.distraction);
  $("#k-total-sub").textContent = range === 1 ? t("today") : t("perDay", fmt(cur.total / Math.max(1, cur.days)));
  $("#k-work-sub").textContent = pct(cur.byKind.work, cur.total);
  $("#k-distraction-sub").textContent = pct(cur.byKind.distraction, cur.total);

  renderChart(range === 1 ? summarize(data.days, lastDays(7, now), data.kinds) : cur, todayKey(now));
  renderHours(cur);
  const hours = siteHours(data.days, keys);
  renderCards(cur, prev);
  renderSuggest(cur, hours);
  renderSites(cur, hours, range === 1 ? data.days[todayKey(now)]?.t || {} : null);
}

function renderChart(sum, today) {
  const box = $("#chart");
  box.textContent = "";
  box.classList.toggle("many", sum.perDay.length > 10);
  const max = Math.max(1, ...sum.perDay.map((d) => d.work + d.distraction + d.neutral));
  $("#chart-max").textContent = max > 1 ? t("longestDay", fmt(max)) : "";
  for (const d of sum.perDay) {
    const [y, mo, da] = d.key.split("-").map(Number);
    const date = new Date(y, mo - 1, da);
    const col = el("div", "day" + (d.key === today ? " today" : ""));
    col.title = t("dayTitle", `${dayName(date.getDay())} ${date.toLocaleDateString(locale(), { day: "numeric", month: "numeric" })}`, fmt(d.work), fmt(d.distraction), fmt(d.neutral));
    const bar = el("div", "bar");
    for (const [k, cls] of [["neutral", "n"], ["distraction", "d"], ["work", "w"]]) {
      const seg = el("i", cls);
      seg.style.height = `${(d[k] / max) * 100}%`;
      bar.appendChild(seg);
    }
    col.append(bar, el("span", "", sum.perDay.length > 10 ? String(da) : dayName(date.getDay())));
    box.appendChild(col);
  }
}

function renderHours(sum) {
  const box = $("#hours");
  box.textContent = "";
  const max = Math.max(...sum.hours);
  sum.hours.forEach((secs, h) => {
    const cell = el("i");
    cell.style.opacity = max > 0 ? String(0.08 + 0.92 * (secs / max)) : "0.08";
    cell.title = t("hourTitle", `${String(h).padStart(2, "0")}:00`, `${String(h + 1).padStart(2, "0")}:00`, fmt(secs));
    box.appendChild(cell);
  });
  $("#hours-note").textContent = max > 0 ? t("hoursNote") : t("hoursNone");
}

function renderCards(cur, prev) {
  const box = $("#cards");
  box.textContent = "";
  for (const c of insights(cur, prev)) {
    const card = el("div", `card ${c.tone}`);
    card.dataset.id = c.id;
    card.append(el("h3", "", c.title), el("p", "", c.text));
    const s = c.id === "top" && ruleFor(c.site);
    if (s) card.appendChild(el("p", "done", t("onYourList", ruleText(s))));
    box.appendChild(card);
  }
}

const ACTION_LABEL = {
  block: () => t("actBlock"),
  limit: (a) => t("actLimit", a.minutes),
  schedule: (a) => t("actHours", `${a.start}-${a.end}`),
};

function actionButton(action, cls) {
  const b = el("button", cls, ACTION_LABEL[action.type](action));
  b.type = "button";
  b.addEventListener("click", () => apply(action));
  return b;
}

/** Blocks worth adding, with a first choice and an alternative each. */
function renderSuggest(cur, hours) {
  const box = $("#suggest");
  box.textContent = "";
  const list = suggestBlocks(cur, hours, data.sites.filter((s) => !s.path).map((s) => s.domain));
  $("#suggest-box").hidden = !list.length;
  for (const sg of list) {
    const card = el("div", "sugg");
    card.dataset.site = sg.site;
    const head = el("div", "sugg-head");
    const img = el("img", "fav"); img.alt = ""; img.src = faviconUrl(sg.site);
    head.append(img, el("b", "", sg.site), el("span", "tag", sg.title));
    card.append(head, el("p", "", sg.text));
    const acts = el("div", "acts");
    sg.actions.forEach((a, i) => acts.appendChild(actionButton(a, i ? "act alt" : "act")));
    card.appendChild(acts);
    box.appendChild(card);
  }
}

/** Why existing blocks can't be changed now, or "". */
const whyLocked = ({ focus, lock }) => (focusActive(focus) ? t("lockedFocus") : changesLocked(lock) ? t("locked") : "");

/** The list entry that covers a whole site, if any. */
const ruleFor = (site) => data.sites.find((s) => s.domain === site && !s.path);

function ruleText(s) {
  if (!s.enabled) return t("pillPaused");
  if (s.limit) return t("ruleLimit", s.limit);
  if (!s.schedule) return t("pillBlocked");
  return t("ruleHours", scheduleWindows(s.schedule).map((w) => `${w.start}-${w.end}`).join(", "));
}

const LIMITS = [15, 30, 45, 60, 90, 120];

/**
 * One row per site: what it is, when it is used, how long, and buttons to block or limit it.
 * hours = siteHours() of the period; todaySpans = today's ranges when only today is shown, else null.
 */
function renderSites(sum, hours, todaySpans) {
  const box = $("#sites");
  box.textContent = "";
  const rows = sum.sites.filter((s) => s.secs >= 1);
  const locked = whyLocked(data);
  const max = rows[0]?.secs || 1;
  for (const s of showAll ? rows : rows.slice(0, SHOW_SITES)) {
    const row = el("div", `site-row ${s.kind}`);
    row.dataset.site = s.site;
    const img = el("img", "fav"); img.alt = ""; img.loading = "lazy"; img.src = faviconUrl(s.site);

    const h = hours[s.site];
    let when = "";
    if (todaySpans) when = spanText(todaySpans[s.site]);
    else if (h) { const w = peakWindow(h); when = w ? t("whenMostly", `${w.start}-${w.end}`) : t("whenSpread"); }
    const who = el("div", "who");
    const whenEl = el("span", "when muted");
    whenEl.title = when;
    // Each range stays on one line; the list may wrap between ranges.
    when.split(", ").forEach((part, i) => { if (i) whenEl.append(", "); whenEl.appendChild(el("span", "rng", part)); });
    who.append(el("span", "name", s.site), whenEl);

    const track = el("div", "track"); const fill = el("i"); fill.style.width = `${(s.secs / max) * 100}%`; track.appendChild(fill);

    const sel = el("select", "kind");
    sel.title = t("kindTitle");
    for (const k of KINDS) { const o = el("option", "", kindLabel(k)); o.value = k; sel.appendChild(o); }
    sel.value = s.kind;
    sel.addEventListener("change", () => setKind(s.site, sel.value));

    row.append(img, who, track, el("span", "time", fmt(s.secs)), el("span", "opens muted", s.visits ? tn("opens", s.visits) : ""), sel, siteActions(s.site, locked));
    box.appendChild(row);
  }
  if (!rows.length) box.appendChild(el("p", "muted", t("sitesNone")));
  $("#more").hidden = showAll || rows.length <= SHOW_SITES;
}

/** Block or limit a site from its row, or show the rule it already has. */
function siteActions(site, locked) {
  const box = el("div", "acts");
  const rule = ruleFor(site);
  if (rule) {
    const tag = el("span", "rule", ruleText(rule));
    tag.title = rule.limit && !rule.schedule ? "" : describeSchedule(rule.schedule);
    box.appendChild(tag);
    if (locked) { const l = el("span", "lock muted", locked); box.appendChild(l); }
    else {
      const rm = el("button", "do-remove", t("remove"));
      rm.type = "button";
      rm.title = t("removeTitle", site);
      rm.setAttribute("aria-label", rm.title);
      rm.addEventListener("click", () => removeRule(site));
      box.appendChild(rm);
    }
    return box;
  }
  // Names the list can't take (localhost, intranet names) get no Block or Limit.
  if (!parseTarget(site)) return box;
  const block = el("button", "do-block", t("block"));
  block.type = "button";
  block.title = t("blockTitle", site);
  block.setAttribute("aria-label", block.title);
  block.addEventListener("click", () => apply({ type: "block", site }));
  const lim = el("select", "do-limit");
  lim.title = t("limitTitle", site);
  lim.appendChild(Object.assign(el("option", "", t("limit")), { value: "" }));
  for (const m of LIMITS) lim.appendChild(Object.assign(el("option", "", t("minPerDay", m)), { value: String(m) }));
  lim.addEventListener("change", () => { if (lim.value) apply({ type: "limit", site, minutes: +lim.value }); });
  box.append(block, lim);
  return box;
}

/** Remember the user's own choice for a site, or forget it when it matches what Busted would guess anyway. */
async function setKind(site, kind) {
  const kinds = { ...data.kinds };
  if (kind === kindOf(site)) delete kinds[site]; else kinds[site] = kind;
  await chrome.storage.local.set({ siteKinds: kinds });
}

/** Turn a suggestion into a real rule on the block list. */
async function apply(action) {
  if (!parseTarget(action.site)) return;
  const { sites = [], focus, lock } = await chrome.storage.local.get(["sites", "focus", "lock"]);
  let site = sites.find((s) => s.domain === action.site && !s.path);
  if (site && whyLocked({ focus, lock })) return load();
  if (!site) { site = { id: crypto.randomUUID(), domain: action.site, enabled: true, schedule: null }; sites.unshift(site); }
  site.enabled = true;
  delete site.group; // a rule picked here is the site's own
  if (action.type === "limit") { site.limit = action.minutes; site.schedule = null; }
  else if (action.type === "block") { delete site.limit; site.schedule = null; }
  else { delete site.limit; site.schedule = { days: [0, 1, 2, 3, 4, 5, 6], start: action.start, end: action.end }; }
  await chrome.storage.local.set({ sites });
}

/** Take a whole-site entry off the block list. Not during a focus session or while locked, same as in the popup. */
async function removeRule(domain) {
  const { sites = [], focus, lock } = await chrome.storage.local.get(["sites", "focus", "lock"]);
  if (whyLocked({ focus, lock })) return load();
  await chrome.storage.local.set({ sites: sites.filter((s) => !(s.domain === domain && !s.path)) });
}

$("#range").addEventListener("click", (e) => {
  const b = e.target.closest("[data-range]");
  if (b) { range = +b.dataset.range; render(); }
});
$("#more").addEventListener("click", () => { showAll = true; render(); });
$("#turn-on").addEventListener("click", () => chrome.storage.local.set({ insights: turnOn() }));
$("#settings-link").addEventListener("click", () => chrome.runtime.openOptionsPage());

// Today's record changes with every page visited while this page is open. Take only what changed
// instead of reading everything again, and redraw only when the page can be seen.
let stale = false;
function redraw() {
  if (document.hidden) stale = true;
  else { stale = false; render(); }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && stale) redraw(); });
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  let hit = false;
  for (const [k, { newValue }] of Object.entries(changes)) {
    if (k.startsWith(DAY_PREFIX)) {
      const day = k.slice(DAY_PREFIX.length);
      if (newValue === undefined) delete data.days[day]; else data.days[day] = newValue;
      hit = true;
    } else if (k === "insights") { data.settings = newValue || {}; hit = true; }
    else if (k === "siteKinds") { data.kinds = newValue || {}; hit = true; }
    else if (k === "focus" || k === "lock") { data[k] = newValue || null; hit = true; }
  }
  if (changes.sites || changes.groups) {
    const { sites = [], groups = [] } = await chrome.storage.local.get(["sites", "groups"]);
    data.sites = applyGroups(sites, groups);
    hit = true;
  }
  if (hit) redraw();
});

load();

// The lock opens and closes, and a focus session ends, without a storage change: redraw when that happens.
let lockedBefore = "";
setInterval(() => {
  const now = whyLocked(data);
  if (now !== lockedBefore) { lockedBefore = now; render(); }
}, 1000);
