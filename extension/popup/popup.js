import {
  STATE_KEYS, normalizeDomain, parseTarget, siteKey, describeSchedule,
  loadState, blockedNow, siteStatus, focusActive, focusEnd, FOCUS_EXIT_WAIT_SEC, limitEnd, limitLeft,
  MAX_MORE_WINDOWS, scheduleWindows, timeText, toMinutes, applyGroups, isActive,
} from "../lib/shared.js";
import { MAX_GROUPS, MAX_GROUP_NAME } from "../lib/backup.js";
import { PRESET_GROUPS, PRESET_ICON } from "../lib/presets.js";
import { DAY_PREFIX, fmt, mood, MOOD_LEVEL, moodLines, summarize, turnOn } from "../lib/insights.js";
import { dayShort, localize, rich, t, tn } from "../lib/i18n.js";
import { changesLocked } from "../lib/lock.js";
import { mountLock } from "../lib/lock-ui.js";
import { todayKey } from "../lib/shared.js";
import { readyToAsk, reviewUrl } from "../lib/rate.js";
import { faviconUrl as browserIcon } from "../lib/browser.js";
import { rememberFocus } from "../lib/focus.js";
import { mirrorPressed } from "../lib/pressed.js";
mirrorPressed();

localize();
const $ = (sel) => document.querySelector(sel);
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon first
const DEFAULT_SCHEDULE = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" };
const DEFAULT_LIMIT = 30; // minutes a day
const FOCUS_MAX_MIN = 180;

// sites, passes (wheel passes), usage (daily-limit time), focus (running session), allow (sites open during "block everything"),
// lock (existing blocks can't be weakened), groups (one rule for several sites). `sites` are as stored: a site in a
// group follows the group's rule, which applyGroups() puts on it where a status is worked out.
let st = { sites: [], groups: [], passes: {}, usage: {}, focus: null, allow: [], lock: null };
// The group screen, while it is open: { id } for a group on the list, or { draft, sites } for one being made.
// A new group is kept here until "Create group"; Cancel throws it away and nothing was saved.
let gv = null;
let prefs = { minutes: 25, mode: "list" }; // last focus session setup
let openId = null; // the site whose editor is open
let showAllPresets = false;
let focusOpen = false;
let confirming = false; // the "are you sure" step before a focus session starts
// A request for a review, shown until it is answered, once Busted has helped (see lib/rate.js).
let rate = { since: Date.now() }; // { since: first popup open, answer?: "yes" | "no" }
let helped = {};

async function load() {
  st = await loadState(true);
  const { focusPrefs } = await chrome.storage.local.get("focusPrefs");
  prefs = { ...prefs, ...focusPrefs };
  const { rate: saved, ...rest } = await chrome.storage.local.get(["rate", "helpedBlocks", "helpedFocus"]);
  helped = rest;
  if (saved) rate = saved; else await chrome.storage.local.set({ rate });
  render();
  renderInsights();
}

// Insights strip: an offer to turn them on, or today's time with a link to the full page.
async function renderInsights() {
  const key = DAY_PREFIX + todayKey();
  const got = await chrome.storage.local.get(["insights", "siteKinds", key]);
  const ins = got.insights || {};
  $("#ins").hidden = !ins.since && !!ins.hidden;
  $("#ins-off").hidden = !!ins.since;
  $("#ins-live").hidden = !ins.since;
  if (!ins.since) return;
  const sum = summarize({ today: got[key] || {} }, ["today"], got.siteKinds || {});
  const line = $("#ins-today");
  line.textContent = "";
  const b = (text, cls) => { const e = document.createElement("b"); e.textContent = text; if (cls) e.className = cls; return e; };
  if (!ins.on) line.append(t("insightsOff"));
  else line.append(...rich("todayTime", b(fmt(sum.total)), b(fmt(sum.byKind.distraction), "dis")));
  // Hoot only speaks up when it is getting out of hand.
  const m = ins.on ? mood(sum.byKind.distraction) : "calm";
  $("#ins-hoot").className = `mood-${m}`;
  $("#ins-mood").textContent = MOOD_LEVEL[m] >= MOOD_LEVEL.annoyed ? moodLines(m).join(" ") : "";
}
$("#ins-on").addEventListener("click", async () => { await chrome.storage.local.set({ insights: turnOn() }); renderInsights(); });
$("#settings-btn").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("#ins-hide").addEventListener("click", async () => { await chrome.storage.local.set({ insights: { hidden: true } }); renderInsights(); });
$("#ins-open").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("dashboard/dashboard.html") }));

async function save() {
  await chrome.storage.local.set({ sites: st.sites, groups: st.groups });
  render();
}

const groupOf = (site) => (site.group && st.groups.find((g) => g.id === site.group)) || null;


const focusOn = () => focusActive(st.focus);
/** Can existing entries be removed, edited or paused right now? */
const canChange = () => !focusOn() && !changesLocked(st.lock);
/**
 * `may`: is this edit allowed right now? A group without sites can be set up even while the list is locked.
 * A group that is still being made is not saved: it only changes on screen until "Create group".
 */
function change(edit, may = canChange) {
  if (!may()) return render();
  edit();
  if (gv?.draft) return render();
  save();
}

/**
 * Save a field that changes while it is being typed in, such as a time, without redrawing the list.
 * A redraw would replace the field under the keyboard and lose the rest of the digits.
 */
function changeQuiet(edit, input, relabel, may = canChange) {
  if (!may()) return render();
  edit();
  if (gv?.draft) return relabel();
  chrome.storage.local.set({ sites: st.sites, groups: st.groups });
  relabel();
  if (input.dataset.redraws) return;
  input.dataset.redraws = "1";
  // Redraw once the keyboard has left the list's fields, so the row's label and status catch up.
  input.addEventListener("blur", () => setTimeout(() => {
    const typing = document.activeElement?.tagName === "INPUT" && $("#list").contains(document.activeElement);
    if (!typing) render();
  }));
}

function showError(msg) {
  const el = $("#error");
  el.textContent = msg;
  el.hidden = !msg;
}

const newSite = (target) => ({ id: crypto.randomUUID(), domain: target.domain, ...(target.path ? { path: target.path } : {}), enabled: true, schedule: null });
const onList = (key) => st.sites.some((s) => siteKey(s) === key);

async function addDomain(raw) {
  const target = parseTarget(raw);
  if (!target) return showError(t("errDomain", "youtube.com"));
  // A pasted link means the whole site; type "youtube.com/shorts" to block one part.
  if (/^\s*[a-z]+:\/\//i.test(raw)) target.path = "";
  if (onList(siteKey(target))) return showError(t("errOnList", siteKey(target)));
  showError("");
  st.sites.unshift(newSite(target));
  await save();
}

const faviconUrl = (domain) => PRESET_ICON[domain] || browserIcon(domain); // bundled ones work offline

const minutes = (sec) => Math.ceil(sec / 60);
const two = (n) => String(n).padStart(2, "0");
/** "23:30" + 60 -> "00:30" */
const addMinutes = (hhmm, add) => { const m = (toMinutes(hhmm) + add) % 1440; return `${two(Math.floor(m / 60))}:${two(m % 60)}`; };
const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

function render() {
  const back = rememberFocus($("#list"), ".item");
  draw();
  back();
  renderGroupView();
}
function draw() {
  const list = $("#list");
  list.innerHTML = "";
  list.classList.toggle("locked", focusOn());
  list.classList.toggle("changes-locked", changesLocked(st.lock));
  const now = new Date();
  const n = st.sites.length;

  if (focusOn() && st.focus.mode === "all") $("#summary").textContent = t("sumFocusAll");
  else if (n) $("#summary").textContent = tn("sumBlocked", n, blockedNow({ ...st, sites: applyGroups(st.sites, st.groups) }, now).length, n);
  else $("#summary").textContent = t("sumNone");
  for (const el of [list, $("#group-list")]) {
    el.classList.toggle("locked", focusOn());
    el.classList.toggle("changes-locked", changesLocked(st.lock));
  }
  $("#rate").hidden = !n || focusOn() || !readyToAsk(rate, helped);

  // Groups have their own place above Quick add. The list below holds the sites with a rule of their own.
  $("#group-list").replaceChildren(...st.groups.map((g) => renderGroup(g, now)));
  $("#groups").hidden = !st.groups.length;
  // "Add group" follows the groups. While there are none, it closes the list instead.
  const addGroup = $("#add-group");
  addGroup.hidden = st.groups.length >= MAX_GROUPS || focusOn();
  if (st.groups.length) $("#groups").after(addGroup); else $("#list-end").append(addGroup);
  drawTag();
  for (const site of st.sites.filter((x) => !groupOf(x))) list.appendChild(renderItem(site, now));
  renderChips();
  renderFocus();
}

// --- quick-add chips ---
function presetSelected(p) {
  return p.domains.every(onList);
}

async function togglePreset(p) {
  showError("");
  if (presetSelected(p)) {
    if (focusOn()) return showError(t("errFocusRemove"));
    if (!canChange()) return showError(t("errLockRemove"));
    st.sites = st.sites.filter((s) => !p.domains.includes(siteKey(s)));
  } else {
    const fresh = p.domains.filter((d) => !onList(d)).map((d) => newSite(parseTarget(d)));
    st.sites = [...fresh, ...st.sites];
  }
  await save();
}

function renderChips() {
  const box = $("#chips");
  box.innerHTML = "";
  const groups = showAllPresets ? PRESET_GROUPS : PRESET_GROUPS.slice(0, 1);
  for (const g of groups) {
    if (showAllPresets) {
      const h = document.createElement("div");
      h.className = "group-name";
      h.textContent = t(g.label);
      box.appendChild(h);
    }
    const row = document.createElement("div");
    row.className = "chip-row";
    for (const p of g.items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (presetSelected(p) ? " sel" : "");
      b.title = t(presetSelected(p) ? "unblockSites" : "blockSites", p.domains.join(", "));
      const img = document.createElement("img");
      img.src = faviconUrl(p.domains[0]);
      img.alt = "";
      img.onerror = () => (img.style.visibility = "hidden");
      b.append(img, p.label);
      b.addEventListener("click", () => togglePreset(p));
      row.appendChild(b);
    }
    box.appendChild(row);
  }
  $("#more").textContent = showAllPresets ? t("less") : t("more");
}

// --- focus session ---
function renderFocus() {
  const on = focusOn();
  const btn = $("#focus-btn");
  btn.classList.toggle("on", on);
  btn.classList.toggle("open", focusOpen && !on);
  btn.textContent = on ? `🎯 ${clock(st.focus.until - Date.now())}` : t("focusBtn");
  btn.setAttribute("aria-label", on ? `${t("focusSession")} ${clock(st.focus.until - Date.now())}` : t("focusSession"));
  $("#focus-panel").hidden = !(focusOpen || on);
  // While a session runs the panel always shows, so there is nothing to open or close.
  if (on) btn.removeAttribute("aria-expanded"); else btn.setAttribute("aria-expanded", String(focusOpen));
  if (on) confirming = false;
  $("#focus-setup").hidden = on || confirming;
  $("#focus-confirm").hidden = on || !confirming;
  $("#focus-running").hidden = !on;

  if (on) {
    $("#focus-left").textContent = clock(st.focus.until - Date.now());
    const end = timeText(new Date(st.focus.until));
    $("#focus-what").textContent = t(st.focus.mode === "all" ? "focusAllUntil" : "focusListUntil", end);
    const leaving = !!st.focus.exitAt;
    $("#exit-note").hidden = !leaving;
    if (leaving) $("#exit-note").textContent = t("focusEnding", clock(focusEnd(st.focus) - Date.now()));
    $("#focus-exit").textContent = leaving ? t("focusKeep") : t("focusEndEarly");
    $("#focus-exit").classList.toggle("primary", leaving);
    return;
  }

  if (confirming) {
    const end = timeText(new Date(Date.now() + prefs.minutes * 60000));
    $("#confirm-title").textContent = tn("focusConfirm", prefs.minutes);
    $("#confirm-what").textContent = prefs.mode === "all"
      ? (st.allow.length ? t("focusWhatExcept", end, st.allow.join(", ")) : t("focusWhatAll", end))
      : t("focusWhatList", end);
    return;
  }

  const custom = $("#focus-custom");
  const preset = [25, 50].includes(prefs.minutes);
  document.querySelectorAll("#focus-mins button").forEach((b) => b.classList.toggle("sel", Number(b.dataset.min) === prefs.minutes));
  custom.classList.toggle("sel", !preset);
  if (document.activeElement !== custom) custom.value = preset ? "" : prefs.minutes;
  document.querySelectorAll("#focus-mode button").forEach((b) => b.classList.toggle("sel", b.dataset.mode === prefs.mode));

  $("#focus-allow").hidden = prefs.mode !== "all";
  const chips = $("#allow-chips");
  chips.innerHTML = "";
  for (const d of st.allow) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip allowed";
    b.title = t("allowStop", d);
    b.textContent = d;
    b.addEventListener("click", () => saveAllow(st.allow.filter((x) => x !== d)));
    chips.appendChild(b);
  }

  const start = $("#focus-start");
  const empty = prefs.mode === "list" && st.sites.length === 0;
  start.disabled = empty;
  start.textContent = t("focusStartMin", prefs.minutes);
  $("#focus-hint").textContent = empty ? t("focusEmpty")
    : t("focusHint", FOCUS_EXIT_WAIT_SEC);
}

async function savePrefs(patch) {
  prefs = { ...prefs, ...patch };
  await chrome.storage.local.set({ focusPrefs: prefs });
  renderFocus();
}

async function saveAllow(allow) {
  if (focusOn()) return; // the allowed sites are fixed while a session runs
  st.allow = allow;
  await chrome.storage.local.set({ focusAllow: allow });
  renderFocus();
}

$("#focus-btn").addEventListener("click", () => { focusOpen = !focusOpen; confirming = false; renderFocus(); });
document.querySelectorAll("#focus-mins button").forEach((b) => b.addEventListener("click", () => savePrefs({ minutes: Number(b.dataset.min) })));
document.querySelectorAll("#focus-mode button").forEach((b) => b.addEventListener("click", () => savePrefs({ mode: b.dataset.mode })));
$("#focus-custom").addEventListener("input", (e) => {
  const m = Math.min(FOCUS_MAX_MIN, Math.floor(Number(e.target.value)));
  if (m >= 1) savePrefs({ minutes: m });
});
$("#allow-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#allow-input");
  const raw = input.value.trim().toLowerCase();
  const d = raw === "localhost" ? raw : normalizeDomain(raw);
  if (!d) return input.select();
  input.value = "";
  if (!st.allow.includes(d)) saveAllow([...st.allow, d]);
});
// Starting takes two clicks: a session can't be stopped, so spell out what is about to happen.
$("#focus-start").addEventListener("click", () => { confirming = true; renderFocus(); });
$("#confirm-back").addEventListener("click", () => { confirming = false; renderFocus(); });
$("#confirm-go").addEventListener("click", async () => {
  if (focusOn()) return;
  confirming = false;
  st.focus = { start: Date.now(), until: Date.now() + prefs.minutes * 60000, mode: prefs.mode };
  await chrome.storage.local.set({ focus: st.focus });
  openId = null;
  render();
});
// Ending early is allowed, but slow: the session stops after a wait, and one click calls it off.
$("#focus-exit").addEventListener("click", async () => {
  if (!focusOn()) return;
  const { exitAt, ...rest } = st.focus;
  st.focus = exitAt ? rest : { ...rest, exitAt: Date.now() + FOCUS_EXIT_WAIT_SEC * 1000 };
  await chrome.storage.local.set({ focus: st.focus });
  renderFocus();
});
// The countdown. When the session runs out, the list unlocks.
setInterval(() => {
  if (!st.focus) return;
  if (focusOn()) return renderFocus();
  st.focus = null;
  render();
}, 1000);

// --- list ---
const PILLS = {
  focus: ["pillFocus", "focus"], paused: ["pillPaused", "paused"], pass: ["pillPass", "pass"],
  blocked: ["pillBlocked", "on"], idle: ["pillOffHours", "idle"], limit: ["pillOpen", "idle"],
};
function paint(pill, is) {
  const [text, cls] = PILLS[is];
  pill.textContent = t(text);
  pill.className = `pill ${cls}`;
}

function renderItem(site, now) {
  const node = $("#item-tpl").content.firstElementChild.cloneNode(true);
  const q = (s) => node.querySelector(s);
  node.dataset.key = siteKey(site);

  q(".fav").src = faviconUrl(site.domain);
  q(".domain").textContent = siteKey(site);

  const status = siteStatus(site, st, now);
  const pill = q(".pill");
  const paintPill = (is) => paint(pill, is);
  paintPill(status);
  node.classList.toggle("off", !site.enabled);
  if (!site.limit) q(".sched").textContent = describeSchedule(site.schedule);
  else if (status === "idle") q(".sched").textContent = t("limitHours", site.limit, describeSchedule(site.schedule));
  else if (limitLeft(site, st.usage, now) > 0) q(".sched").textContent = t("limitLeft", minutes(limitLeft(site, st.usage, now)), site.limit);
  else {
    const time = timeText(limitEnd(site, now));
    q(".sched").textContent = time === "00:00" ? tn("limitUsed", site.limit) : tn("limitUsedUntil", site.limit, site.limit, time);
  }

  const enabled = q(".enabled");
  enabled.checked = site.enabled;
  enabled.addEventListener("change", () => {
    // Resuming a site is always fine; pausing one is not while the list is locked.
    if (focusOn() || (!enabled.checked && !canChange())) return render();
    site.enabled = enabled.checked;
    save();
  });

  // Screen readers hear each row's buttons on their own, so the names say which site they belong to.
  const name = siteKey(site);
  enabled.setAttribute("aria-label", `${t("switchTitle")}: ${name}`);
  q(".remove").setAttribute("aria-label", `${t("remove")}: ${name}`);
  q(".remove").addEventListener("click", () => {
    change(() => { st.sites = st.sites.filter((s) => s.id !== site.id); });
  });

  const editor = q(".editor");
  const toggle = q(".toggle-edit");
  editor.hidden = openId !== site.id || !canChange();
  toggle.classList.toggle("active", !editor.hidden);
  toggle.setAttribute("aria-label", `${t("editTitle")}: ${name}`);
  toggle.setAttribute("aria-expanded", String(!editor.hidden));
  toggle.addEventListener("click", () => {
    if (!canChange()) return;
    openId = openId === site.id ? null : site.id;
    render();
  });
  // --- editor: always / schedule / daily limit, which can also have hours ---
  const mode = site.limit ? "limit" : site.schedule ? "schedule" : "always";
  q(".sched-fields").hidden = !site.schedule;
  q(".hours-hint").hidden = mode !== "limit";
  q(".in-hours").checked = !!site.schedule;
  q(".limit-fields").hidden = mode !== "limit";
  const sch = site.schedule || { ...DEFAULT_SCHEDULE, days: [...DEFAULT_SCHEDULE.days] };

  node.querySelectorAll(".seg button").forEach((b) => {
    b.classList.toggle("sel", b.dataset.mode === mode);
    b.addEventListener("click", () => {
      if (b.dataset.mode === mode) return;
      change(() => {
        site.schedule = b.dataset.mode === "schedule" ? (site.schedule || sch) : null;
        if (b.dataset.mode === "limit") site.limit = DEFAULT_LIMIT;
        else delete site.limit;
      });
    });
  });

  // The label and the status follow a time change at once; the rest of the row waits for the redraw.
  const relabel = () => {
    if (!site.limit) q(".sched").textContent = describeSchedule(site.schedule);
    paintPill(siteStatus(site, st, new Date()));
  };
  bindHours(editor, sch, relabel);
  q(".in-hours").addEventListener("change", (e) => change(() => { site.schedule = e.target.checked ? sch : null; }));

  const limitMin = q(".limit-min");
  limitMin.value = site.limit || DEFAULT_LIMIT;
  const setLimit = (m) => {
    m = Math.min(600, Math.floor(Number(m)));
    if (!(m >= 1)) return;
    change(() => { site.limit = m; });
  };
  limitMin.addEventListener("change", () => setLimit(limitMin.value));
  node.querySelectorAll(".limit-row button").forEach((b) => {
    b.classList.toggle("sel", Number(b.dataset.limit) === site.limit);
    b.addEventListener("click", () => setLimit(b.dataset.limit));
  });

  return node;
}

/**
 * The days and hours of a schedule `sch`, in the fields under `root` (a site's editor or a group's).
 * `relabel` keeps the row's own line of text right while its hours are typed; the rest catches up at the next redraw.
 */
function bindHours(root, sch, relabel, may = canChange) {
  const q = (s) => root.querySelector(s);
  const daysEl = q(".days");
  for (const d of DAY_ORDER) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = dayShort(d);
    b.classList.toggle("sel", sch.days.includes(d));
    b.addEventListener("click", () => {
      change(() => { sch.days = sch.days.includes(d) ? sch.days.filter((x) => x !== d) : [...sch.days, d]; }, may);
    });
    daysEl.appendChild(b);
  }

  const presets = { weekdays: [1, 2, 3, 4, 5], weekends: [0, 6], all: [0, 1, 2, 3, 4, 5, 6] };
  root.querySelectorAll(".presets button").forEach((b) =>
    b.addEventListener("click", () => {
      change(() => { sch.days = [...presets[b.dataset.preset]]; }, may);
    })
  );

  const start = q(".start");
  const end = q(".end");
  start.value = sch.start;
  end.value = sch.end;
  const onTime = (e) => {
    if (!start.value || !end.value) return;
    changeQuiet(() => { sch.start = start.value; sch.end = end.value; }, e.target, relabel, may);
  };
  start.addEventListener("change", onTime);
  end.addEventListener("change", onTime);

  // More hours on the same days.
  (sch.more || []).forEach((w, i) => {
    const row = q(".times").cloneNode(true);
    const [from, to] = row.querySelectorAll("input");
    from.className = "more-start"; to.className = "more-end";
    from.value = w.start; to.value = w.end;
    for (const input of [from, to]) {
      input.addEventListener("change", () => { if (from.value && to.value) changeQuiet(() => { sch.more[i] = { start: from.value, end: to.value }; }, input, relabel, may); });
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon more-remove";
    remove.title = t("hoursRemove");
    remove.textContent = "✕";
    remove.addEventListener("click", () => change(() => {
      sch.more = sch.more.filter((_, k) => k !== i);
      if (!sch.more.length) delete sch.more;
    }, may));
    row.append(remove);
    q(".more-windows").append(row);
  });
  q(".add-window").hidden = (sch.more || []).length >= MAX_MORE_WINDOWS;
  q(".add-window").addEventListener("click", () => change(() => {
    const { end: last } = scheduleWindows(sch).at(-1);
    sch.more = [...(sch.more || []), { start: addMinutes(last, 60), end: addMinutes(last, 180) }];
  }, may));
}

// --- groups ---
function groupStatus(g, now) {
  if (focusOn() && st.focus.mode === "list") return "focus";
  if (g.enabled === false) return "paused";
  return isActive({ enabled: true, schedule: g.schedule }, now) ? "blocked" : "idle";
}

/** A group on the main screen: its name, where it stands, its hours and sites, and one switch for all of them. */
function renderGroup(g, now) {
  const node = $("#group-tpl").content.firstElementChild.cloneNode(true);
  const q = (s) => node.querySelector(s);
  const members = st.sites.filter((site) => site.group === g.id);
  node.dataset.key = `group:${g.id}`;
  node.classList.toggle("off", g.enabled === false);
  q(".gname").textContent = g.name;
  paint(q(".pill"), groupStatus(g, now));
  q(".sched").textContent = `${describeSchedule(g.schedule)} · ${tn("groupSites", members.length)}`;
  q(".gsites").textContent = members.map(siteKey).join(", ");
  // Everything about a group is done on its own screen.
  q(".gopen").addEventListener("click", () => { gv = { id: g.id }; render(); });

  const enabled = q(".enabled");
  enabled.checked = g.enabled !== false;
  enabled.addEventListener("change", () => {
    // As for a site: resuming is always fine, pausing is not while the list is locked.
    if (focusOn() || (!enabled.checked && !canChange())) return render();
    g.enabled = enabled.checked;
    save();
  });
  return node;
}

// --- the group screen ---
const newSchedule = () => ({ ...DEFAULT_SCHEDULE, days: [...DEFAULT_SCHEDULE.days] });
$("#add-group").addEventListener("click", () => {
  if (focusOn() || st.groups.length >= MAX_GROUPS) return;
  gv = { draft: { id: crypto.randomUUID(), name: "", enabled: true, schedule: newSchedule() }, sites: [] };
  render();
  $("#group-view .gname-input").focus();
});
const closeGroup = () => { gv = null; render(); $("#domain").focus(); };

/** Put a site that is already on the list into group `g`: it follows the group from now on. */
function join(site, g) {
  site.group = g.id;
  site.schedule = null;
  delete site.limit;
  site.enabled = true;
}
/** Take a site out of its group. It keeps the group's hours as its own, so nothing is blocked less. */
function leave(site, g) {
  delete site.group;
  site.schedule = g.schedule ? structuredClone(g.schedule) : null;
  if (g.enabled === false) site.enabled = false;
}

function renderGroupView() {
  const box = $("#group-view");
  const g = gv && (gv.draft || st.groups.find((x) => x.id === gv.id));
  if (!g) gv = null;
  document.body.classList.toggle("grouping", !!g);
  box.hidden = !g;
  if (!g) return box.replaceChildren();

  const back = rememberFocus(box, ".gv, .member");
  const node = $("#gview-tpl").content.firstElementChild.cloneNode(true);
  const q = (s) => node.querySelector(s);
  const isNew = !!gv.draft;
  // A new group holds its sites itself until it is created: sites to add, or ones on the list to move in.
  const members = isNew ? gv.sites : st.sites.filter((site) => site.group === g.id);
  // A group without sites blocks nothing, so it can be set up even while the list is locked.
  const may = () => isNew || canChange() || (!focusOn() && !st.sites.some((site) => site.group === g.id));
  node.dataset.key = "group-view";
  node.classList.toggle("fixed", !may());
  node.classList.toggle("no-remove", !isNew && !canChange());

  const pill = q(".pill");
  pill.hidden = isNew;
  if (!isNew) paint(pill, groupStatus(g, new Date()));

  const name = q(".gname-input");
  name.value = g.name;
  name.maxLength = MAX_GROUP_NAME;
  name.addEventListener("input", () => {
    const typed = name.value.trim().slice(0, MAX_GROUP_NAME);
    if (isNew) { g.name = typed; return; }
    if (!typed || !may()) return;
    g.name = typed;
    chrome.storage.local.set({ groups: st.groups });
  });

  const mode = g.schedule ? "schedule" : "always";
  const sch = g.schedule || newSchedule();
  q(".sched-fields").hidden = !g.schedule;
  node.querySelectorAll(".seg button").forEach((b) => {
    b.classList.toggle("sel", b.dataset.mode === mode);
    b.addEventListener("click", () => {
      if (b.dataset.mode !== mode) change(() => { g.schedule = b.dataset.mode === "schedule" ? sch : null; }, may);
    });
  });
  bindHours(q(".rule"), sch, () => { if (!isNew) paint(pill, groupStatus(g, new Date())); }, may);

  // --- its sites ---
  const error = q(".gv-error");
  const fail = (msg) => { error.textContent = msg; error.hidden = false; };
  const has = (key) => members.some((site) => siteKey(site) === key);
  /** Add one address to the group. Returns false, with a message on screen, if it can't be done. */
  const add = (raw) => {
    const target = parseTarget(raw);
    if (!target) return fail(t("errDomain", "youtube.com")), false;
    if (/^\s*[a-z]+:\/\//i.test(raw)) target.path = "";
    const key = siteKey(target);
    if (has(key)) return fail(t("errOnList", key)), false;
    const onTheList = st.sites.find((site) => siteKey(site) === key);
    // Moving a site that is already blocked changes its rule, so that needs the list to be unlocked. A new site never does.
    if (onTheList && !canChange()) return fail(t("groupLocked", key)), false;
    if (isNew) gv.sites.push(onTheList || newSite(target));
    else if (onTheList) join(onTheList, g);
    else st.sites.unshift({ ...newSite(target), group: g.id });
    return true;
  };
  const commit = () => (isNew ? render() : save());
  q(".gv-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!add(q(".gv-domain").value)) return q(".gv-domain").select();
    await commit();
    $("#group-view .gv-domain")?.focus(); // ready for the next one
  });
  const remove = (site) => {
    if (isNew) gv.sites = gv.sites.filter((x) => x !== site);
    else if (canChange()) leave(site, g);
  };

  // The popular sites, one click each. A marked one is already in this group; clicking it again takes it out.
  for (const p of PRESET_GROUPS[0].items) {
    const b = document.createElement("button");
    const inGroup = p.domains.every(has);
    b.type = "button";
    b.className = "chip" + (inGroup ? " sel" : "");
    const img = document.createElement("img");
    img.src = faviconUrl(p.domains[0]);
    img.alt = "";
    img.onerror = () => (img.style.visibility = "hidden");
    b.append(img, p.label);
    b.addEventListener("click", () => {
      if (inGroup) for (const site of members.filter((x) => p.domains.includes(siteKey(x)))) remove(site);
      else if (!p.domains.filter((d) => !has(d)).every(add)) return;
      commit();
    });
    q(".gv-chips").appendChild(b);
  }

  for (const site of members) {
    const row = document.createElement("li");
    row.className = "member";
    row.dataset.key = siteKey(site);
    const img = document.createElement("img");
    img.className = "fav";
    img.alt = "";
    img.src = faviconUrl(site.domain);
    const text = document.createElement("span");
    text.className = "domain";
    text.textContent = siteKey(site);
    const x = document.createElement("button");
    x.type = "button";
    x.className = "icon remove";
    x.textContent = "✕";
    x.title = t("groupTakeOut");
    x.setAttribute("aria-label", t("groupTakeOut"));
    x.addEventListener("click", () => { remove(site); commit(); });
    row.append(img, text, x);
    q(".members").appendChild(row);
  }
  q(".group-empty").hidden = members.length > 0;

  // --- leaving the screen ---
  q(".gv-back").addEventListener("click", closeGroup);
  q(".gv-cancel").hidden = !isNew;
  q(".gv-cancel").addEventListener("click", closeGroup);
  q(".gv-save").textContent = t(isNew ? "groupCreate" : "groupDone");
  q(".gv-save").addEventListener("click", async () => {
    if (!isNew) return closeGroup();
    const taken = st.groups.map((x) => x.name);
    let named = g.name || t("groupNewName");
    for (let i = 2; !g.name && taken.includes(named); i++) named = `${t("groupNewName")} ${i}`;
    st.groups.push({ ...g, name: named });
    for (const site of gv.sites) {
      if (st.sites.includes(site)) { if (canChange()) join(site, g); } else st.sites.unshift({ ...site, group: g.id });
    }
    gv = null;
    await save();
    $("#domain").focus();
  });
  q(".delete-group").hidden = isNew;
  q(".gv-delete-hint").hidden = isNew;
  q(".delete-group").addEventListener("click", () => change(() => {
    st.sites = st.sites.filter((site) => site.group !== g.id);
    st.groups = st.groups.filter((x) => x.id !== g.id);
    gv = null;
  }, may));

  box.replaceChildren(node);
  back();
}

$("#add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#domain");
  if (!input.value.trim() && tagShown()) return blockCurrent();
  await addDomain(input.value);
  if ($("#error").hidden) { input.value = ""; drawTag(); }
});

// --- the site in the tab behind the popup, when it is a website ---
// It waits in the box as a tag, so Block (or Enter) adds it with nothing typed. Typing something else puts it away.
let currentHost = "", tagOff = false;
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (!tab?.url || !/^https?:/.test(tab.url)) return;
  currentHost = normalizeDomain(new URL(tab.url).hostname);
  if (currentHost) drawTag();
});
const tagShown = () => !!currentHost && !tagOff && !onList(currentHost) && !$("#domain").value;

function drawTag() {
  const tag = $("#tab-tag"), on = tagShown();
  tag.hidden = !on;
  $("#domain").placeholder = on ? "" : t("domainHint");
  $("#add-form button[type=submit]").title = on ? t("blockNamed", currentHost) : "";
  if (!on || tag.dataset.host === currentHost) return;
  tag.dataset.host = currentHost;
  const img = tag.querySelector("img");
  img.hidden = false;
  img.onerror = () => { img.hidden = true; };
  img.src = faviconUrl(currentHost);
  tag.querySelector(".tag-name").textContent = currentHost;
}

/** A site with a Quick add chip is blocked the way its chip blocks it (X is x.com and twitter.com). */
async function blockCurrent() {
  const chip = PRESET_GROUPS[0].items.find((p) => p.domains.includes(currentHost));
  if (chip && !presetSelected(chip)) return togglePreset(chip);
  return addDomain(currentHost);
}

$("#domain").addEventListener("input", drawTag);
// Backspace in the empty box takes the tag out, as it would the last thing typed.
$("#domain").addEventListener("keydown", (e) => { if (e.key === "Backspace" && tagShown()) { tagOff = true; drawTag(); } });
$("#tab-tag .tag-x").addEventListener("click", () => { tagOff = true; drawTag(); $("#domain").focus(); });

$("#more").addEventListener("click", () => {
  showAllPresets = !showAllPresets;
  renderChips();
});

// Passes, daily-limit time and focus sessions can change while the popup is open.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === "local" && Object.keys(changes).some((k) => k === "insights" || k.startsWith(DAY_PREFIX))) renderInsights();
  if (area !== "local" || !STATE_KEYS.some((k) => changes[k])) return;
  // Daily-limit time is written about once a minute. Only a list with a limit on it shows that time.
  const onlyUsage = STATE_KEYS.every((k) => k === "usage" || !changes[k]);
  if (onlyUsage && !st.sites.some((s) => s.limit)) { st.usage = changes.usage.newValue || {}; return; }
  const fresh = await loadState(true);
  // Don't redraw the list under someone typing in it; the next change will catch up.
  const at = document.activeElement;
  const typing = at?.tagName === "INPUT" && at.type !== "checkbox" && ($("#list").contains(at) || $("#group-view").contains(at));
  // The list itself can change elsewhere too (the Insights page, a loaded backup). While a field in it is
  // being typed in, the rows on screen still belong to our own copy, so that one is kept until the typing ends.
  st = typing ? { ...fresh, sites: st.sites, groups: st.groups } : fresh;
  if (!typing) render();
});

async function answerRate(answer) {
  rate = { ...rate, answer };
  await chrome.storage.local.set({ rate });
  render();
}
$("#rate-no").addEventListener("click", () => answerRate("no"));
$("#rate-go").addEventListener("click", async () => {
  await answerRate("yes");
  chrome.tabs.create({ url: reviewUrl() });
});

$("#domain").focus();
load().then(() => mountLock($("#lock-bar"), (lock) => { st.lock = lock; render(); }));

// Lets the worker know that the popup is open, so it keeps counting the page behind it and brings today's time
// up to date. Chrome ends the connection when the worker goes to sleep, so connect again while the popup is open.
(function stayConnected() {
  if (!chrome.runtime?.id) return; // the extension was just updated or removed
  chrome.runtime.connect({ name: "popup" }).onDisconnect.addListener(stayConnected);
})();
