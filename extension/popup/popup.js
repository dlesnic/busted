import {
  STATE_KEYS, normalizeDomain, parseTarget, siteKey, describeSchedule,
  loadState, blockedNow, siteStatus, focusActive, focusEnd, FOCUS_EXIT_WAIT_SEC, limitEnd, limitLeft,
  MAX_MORE_WINDOWS, scheduleWindows, timeText, toMinutes,
} from "../lib/shared.js";
import { PRESET_GROUPS, PRESET_ICON } from "../lib/presets.js";
import { DAY_PREFIX, fmt, mood, MOOD_LEVEL, moodLines, summarize, turnOn } from "../lib/insights.js";
import { dayShort, localize, rich, t, tn } from "../lib/i18n.js";
import { changesLocked } from "../lib/lock.js";
import { mountLock } from "../lib/lock-ui.js";
import { todayKey } from "../lib/shared.js";
import { readyToAsk, reviewUrl } from "../lib/rate.js";
import { faviconUrl as browserIcon } from "../lib/browser.js";
import { rememberFocus } from "../lib/focus.js";

localize();
const $ = (sel) => document.querySelector(sel);
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon first
const DEFAULT_SCHEDULE = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" };
const DEFAULT_LIMIT = 30; // minutes a day
const FOCUS_MAX_MIN = 180;

// sites, passes (wheel passes), usage (daily-limit time), focus (running session), allow (sites open during "block everything"),
// lock (existing blocks can't be weakened)
let st = { sites: [], passes: {}, usage: {}, focus: null, allow: [], lock: null };
let prefs = { minutes: 25, mode: "list" }; // last focus session setup
let openId = null;
let showAllPresets = false;
let focusOpen = false;
let confirming = false; // the "are you sure" step before a focus session starts
// A request for a review, shown until it is answered, once Busted has helped (see lib/rate.js).
let rate = { since: Date.now() }; // { since: first popup open, answer?: "yes" | "no" }
let helped = {};

async function load() {
  st = await loadState();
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
  await chrome.storage.local.set({ sites: st.sites });
  render();
}

const focusOn = () => focusActive(st.focus);
/** Can existing entries be removed, edited or paused right now? */
const canChange = () => !focusOn() && !changesLocked(st.lock);
function change(edit) {
  if (!canChange()) return render();
  edit();
  save();
}

/**
 * Save a field that changes while it is being typed in, such as a time, without redrawing the list.
 * A redraw would replace the field under the keyboard and lose the rest of the digits.
 */
function changeQuiet(edit, input, relabel) {
  if (!canChange()) return render();
  edit();
  chrome.storage.local.set({ sites: st.sites });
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
}
function draw() {
  const list = $("#list");
  list.innerHTML = "";
  list.classList.toggle("locked", focusOn());
  list.classList.toggle("changes-locked", changesLocked(st.lock));
  const now = new Date();
  const n = st.sites.length;

  if (focusOn() && st.focus.mode === "all") $("#summary").textContent = t("sumFocusAll");
  else if (n) $("#summary").textContent = tn("sumBlocked", n, blockedNow(st, now).length, n);
  else $("#summary").textContent = t("sumNone");
  $("#empty").hidden = n > 0;
  $("#rate").hidden = !n || focusOn() || !readyToAsk(rate, helped);

  for (const site of st.sites) list.appendChild(renderItem(site, now));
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
  $("#focus-panel").hidden = !(focusOpen || on);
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
function renderItem(site, now) {
  const node = $("#item-tpl").content.firstElementChild.cloneNode(true);
  const q = (s) => node.querySelector(s);
  node.dataset.key = siteKey(site);

  q(".fav").src = faviconUrl(site.domain);
  q(".domain").textContent = siteKey(site);

  const status = siteStatus(site, st, now);
  const pill = q(".pill");
  const paintPill = (is) => {
    const [text, cls] = {
      focus: ["pillFocus", "focus"], paused: ["pillPaused", "paused"], pass: ["pillPass", "pass"],
      blocked: ["pillBlocked", "on"], idle: ["pillOffHours", "idle"], limit: ["pillOpen", "idle"],
    }[is];
    pill.textContent = t(text);
    pill.className = `pill ${cls}`;
  };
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

  q(".remove").addEventListener("click", () => {
    change(() => { st.sites = st.sites.filter((s) => s.id !== site.id); });
  });

  const editor = q(".editor");
  const toggle = q(".toggle-edit");
  editor.hidden = openId !== site.id || !canChange();
  toggle.classList.toggle("active", !editor.hidden);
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

  const daysEl = q(".days");
  for (const d of DAY_ORDER) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = dayShort(d);
    b.classList.toggle("sel", sch.days.includes(d));
    b.addEventListener("click", () => {
      change(() => { sch.days = sch.days.includes(d) ? sch.days.filter((x) => x !== d) : [...sch.days, d]; });
    });
    daysEl.appendChild(b);
  }

  const presets = { weekdays: [1, 2, 3, 4, 5], weekends: [0, 6], all: [0, 1, 2, 3, 4, 5, 6] };
  node.querySelectorAll(".presets button").forEach((b) =>
    b.addEventListener("click", () => {
      change(() => { sch.days = [...presets[b.dataset.preset]]; });
    })
  );

  const start = q(".start");
  const end = q(".end");
  start.value = sch.start;
  end.value = sch.end;
  // The row's own line of text, kept right while its hours are typed. The rest catches up at the next redraw.
  // The label and the status follow a time change at once; the rest of the row waits for the redraw.
  const relabel = () => {
    if (!site.limit) q(".sched").textContent = describeSchedule(site.schedule);
    paintPill(siteStatus(site, st, new Date()));
  };
  const onTime = (e) => {
    if (!start.value || !end.value) return;
    changeQuiet(() => { sch.start = start.value; sch.end = end.value; }, e.target, relabel);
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
      input.addEventListener("change", () => { if (from.value && to.value) changeQuiet(() => { sch.more[i] = { start: from.value, end: to.value }; }, input, relabel); });
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon more-remove";
    remove.title = t("hoursRemove");
    remove.textContent = "✕";
    remove.addEventListener("click", () => change(() => {
      sch.more = sch.more.filter((_, k) => k !== i);
      if (!sch.more.length) delete sch.more;
    }));
    row.append(remove);
    q(".more-windows").append(row);
  });
  q(".add-window").hidden = (sch.more || []).length >= MAX_MORE_WINDOWS;
  q(".add-window").addEventListener("click", () => change(() => {
    const { end: last } = scheduleWindows(sch).at(-1);
    sch.more = [...(sch.more || []), { start: addMinutes(last, 60), end: addMinutes(last, 180) }];
  }));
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

$("#add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#domain");
  addDomain(input.value).then(() => { if ($("#error").hidden) input.value = ""; });
});

$("#block-current").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !/^https?:/.test(tab.url)) return showError(t("errTab"));
  addDomain(new URL(tab.url).hostname);
});

$("#more").addEventListener("click", () => {
  showAllPresets = !showAllPresets;
  renderChips();
});

// Passes, daily-limit time and focus sessions can change while the popup is open.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === "local" && Object.keys(changes).some((k) => k === "insights" || k.startsWith(DAY_PREFIX))) renderInsights();
  if (area !== "local" || !STATE_KEYS.some((k) => changes[k])) return;
  const fresh = await loadState();
  // Don't redraw the list under someone typing in it; the next change will catch up.
  const typing = document.activeElement?.tagName === "INPUT" && document.activeElement.type !== "checkbox" && $("#list").contains(document.activeElement);
  // The list itself can change elsewhere too (the Insights page, a loaded backup). While a field in it is
  // being typed in, the rows on screen still belong to our own copy, so that one is kept until the typing ends.
  st = typing ? { ...fresh, sites: st.sites } : fresh;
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
