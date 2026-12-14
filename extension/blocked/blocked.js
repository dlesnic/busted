import { dayName, localize, t, tn } from "../lib/i18n.js";
import { blockReason, describeSchedule, findBlock, focusActive, focusEnd, FOCUS_EXIT_WAIT_SEC, limitEnd, loadState, parseTarget, scheduleEnd, siteKey, timeText, todayKey, urlMatches } from "../lib/shared.js";
import { addTry } from "../lib/insights.js";
import { PRESET_GROUPS, PRESET_ICON } from "../lib/presets.js";
import { initCharts } from "./charts.js";
import { countBlock } from "../lib/rate.js";
import { faviconUrl as browserIcon, goToNewTab } from "../lib/browser.js";

localize();
const $ = (id) => document.getElementById(id);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// A whole site ("youtube.com") or one part of it ("youtube.com/shorts").
const target = parseTarget(new URLSearchParams(location.search).get("site"));
const site = target ? siteKey(target) : t("thisSite");

// What Hoot says (message names). The page already names the site and the reason, so these don't repeat them.
const LINES = [
  "line1",
  "line2",
  "line3",
  "line4",
  "line5",
  "line6",
  "line7",
  "line8",
  "line9",
  "line10",
  "line11",
  "line12",
  "line13",
  "line14",
];
/** From the second try on, Hoot comments on how often you tried. */
function lineFor(n) {
  if (n <= 1) return t(pick(LINES));
  if (n <= 3) return t("again1");
  if (n <= 6) return t("again2");
  if (n <= 10) return t("again3");
  if (n <= 20) return t("again4");
  return t("again5");
}

/** Count this try. The total for today is always kept; the history only while Insights is on. */
async function bumpCounter() {
  const key = todayKey();
  const { stats = {}, tries, insights, helpedBlocks } = await chrome.storage.local.get(["stats", "tries", "insights", "helpedBlocks"]);
  const today = stats[key] || {};
  today[site] = (today[site] || 0) + 1;
  await chrome.storage.local.set({ stats: { [key]: today }, helpedBlocks: countBlock(helpedBlocks), ...(insights?.on && target ? { tries: addTry(tries, site) } : {}) });
  return today[site];
}

const siteIcon = () => PRESET_ICON[target.domain] || browserIcon(target.domain);

async function init() {
  $("site").textContent = site;
  if (target) $("site-icon").src = siteIcon(); else $("site-icon").hidden = true;
  let n = 1;
  try { n = await bumpCounter(); } catch (e) { console.warn(e); }
  $("count").textContent = tn("triesToday", n);
  $("roast").textContent = lineFor(n);
  if (target) await initCharts(target, site); else $("offer").hidden = true;
  await explain();
  document.body.dataset.ready = "1";
}

// --- buttons ---
// Don't use history.back(): the previous entry is often the blocked site itself.
$("back").addEventListener("click", () => {
  chrome.tabs.getCurrent((tab) => tab && goToNewTab(tab));
});

$("guard").addEventListener("click", () => {
  const g = $("guard"), before = $("roast").textContent;
  g.classList.remove("shake");
  void g.offsetWidth; // restart animation
  g.classList.add("shake");
  $("roast").textContent = pick(LINES.map((l) => t(l)).filter((l) => l !== before));
});

// --- why it's blocked ---
// Where the tab was when it got blocked; it goes back there by itself when a focus session ends.
let sent = false; // a block sent the tab here, with the address it was on
const cameFrom = (() => {
  try {
    const u = new URL(new URLSearchParams(location.search).get("url"));
    if (target && /^https?:$/.test(u.protocol) && urlMatches(u, target)) { sent = true; return u.href; }
  } catch { /* no address given */ }
  return target ? `https://${site}` : null;
})();

/** True once the background has lifted every rule that stops this site. */
async function rulesLifted() {
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  const has = (type, filter) => rules.some((r) => r.action.type === type && r.condition.urlFilter === filter);
  return !has("block", `||${site}^`) && (!has("block", "|http") || has("allow", `||${site}^`));
}

let inFocus = false; // this page was shown during a focus session
let wasTimed = false; // ... or for a schedule or a daily limit, which also end by themselves
let returning = false;
let first = true; // nothing has been read yet: the block may already be over by the time this page is ready
const clock = (ms) => { const t = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

/** "18:00", or with the day when it is more than a day away. Midnight belongs to the day that ends. */
function untilText(end, now) {
  const time = timeText(end) === "00:00" ? "" : timeText(end);
  if (end - now <= 86400000) return time ? t("until", time) : t("untilMidnight");
  return time ? t("until", `${dayName(end.getDay())} ${time}`) : t("untilDayEnd", dayName((end.getDay() + 6) % 7));
}

/** Headline, progress bar and facts for the reason this site is blocked. */
function showReason({ title, part = null, label = "", fact = "", side = "", exit = "" }) {
  set("headline", title);
  set("fact", fact);
  set("side", side);
  $("side").hidden = !side;
  $("meter").hidden = part === null;
  if (part !== null) {
    $("meter").firstElementChild.style.width = `${Math.max(0, Math.min(100, part * 100))}%`;
    $("meter").setAttribute("aria-label", label);
  }
  $("focus-exit").hidden = !exit;
  set("focus-exit", exit);
  $("facts").hidden = !fact && !side && !exit;
  $("status").hidden = part === null && $("facts").hidden;
}

async function explain() {
  const st = await loadState(), now = new Date();
  const why = blockReason(site, st, now);
  if (why?.kind === "focus") {
    first = false;
    inFocus = true;
    const { start, until, exitAt } = st.focus;
    if (exitAt) {
      showReason({ title: t("endingIn", clock(focusEnd(st.focus) - now)), fact: t("changedMind"), exit: t("focusKeep") });
    } else {
      // Sessions started before 1.4.1 have no start time, so they show no bar.
      const min = start ? Math.round((until - start) / 60000) : 0;
      showReason({
        title: t("leftToFocus", clock(until - now)), part: start ? (now - start) / (until - start) : null,
        label: t("focusProgress"), fact: min ? t("minSession", min) : t("focusSession"), exit: t("focusEndEarly"),
      });
    }
    $("focus-exit").classList.toggle("stay", !!exitAt);
  } else if ((inFocus || wasTimed || (first && sent && !why)) && cameFrom && !findBlock(cameFrom, st)) {
    // The session, the hours or the day ended while this page was open (or just as it opened) and nothing else blocks the site: go back to it.
    showReason(inFocus ? { title: t("focusDone"), fact: t("opening", site) } : { title: t("opening", site) });
    if (!returning && !spinning) {
      returning = true;
      for (let k = 0; k < 25 && !(await rulesLifted()); k++) await sleep(200);
      // Leave only when the site will really open. Otherwise the tab would come straight back here.
      if (inFocus || wasTimed || (await rulesLifted())) location.replace(cameFrom); else first = returning = false;
    }
  } else {
    first = false;
    inFocus = false;
    wasTimed = why?.kind === "schedule" || why?.kind === "limit";
    const end = why?.kind === "schedule" ? scheduleEnd(why.entry, now) : null;
    if (why?.kind === "limit") {
      const open = timeText(limitEnd(why.entry, now));
      showReason({ title: t("limitReached"), part: 1, label: t("limitUp"), fact: tn("limitUsedOf", why.entry.limit, why.entry.limit, why.entry.limit), side: open === "00:00" ? t("resetsMidnight") : t("opensAt", open) });
    } else if (end) {
      showReason({ title: untilText(end, now), fact: describeSchedule(why.entry.schedule) });
    } else {
      showReason({ title: why ? t("youBlocked") : t("isBlocked") });
    }
  }
}
// Ending early is allowed, but slow: the session stops after a wait, and one click calls it off.
$("focus-exit").addEventListener("click", async () => {
  const { focus } = await chrome.storage.local.get("focus");
  if (!focusActive(focus)) return;
  const { exitAt, ...rest } = focus;
  await chrome.storage.local.set({ focus: exitAt ? rest : { ...rest, exitAt: Date.now() + FOCUS_EXIT_WAIT_SEC * 1000 } });
  explain();
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && (changes.focus || changes.sites || changes.groups)) explain(); });
setInterval(explain, 1000);


// Hoot leans toward the cursor
addEventListener("pointermove", (e) => {
  const r = $("guard").getBoundingClientRect();
  const dx = (e.clientX - (r.left + r.width / 2)) / innerWidth;
  $("guard").style.setProperty("--tilt", `${Math.max(-1, Math.min(1, dx * 2)) * 8}deg`);
});

// --- Wheel of Freedom (casino edition) ---
// The outcome is decided first (see passOdds below), then the wheel is aimed at
// a random spot inside the chosen slice. The 5-minute pass slice is drawn thin
// on purpose, but the real chance of landing on it is much better than it looks.
const FORCE_WIN = false; // TEST ONLY: every spin wins. Set to false before publishing.
const PASS_MINUTES = FORCE_WIN ? 1 : 5; // TEST ONLY: 1 minute while FORCE_WIN is on
const COOLDOWN_MIN = 20;
const CUTSCENE_MAX_MS = 15000; // the cutscene is ~5 s; never wait longer than this for it
// A pass covers every domain of the same site (x.com + twitter.com, all Amazon stores...).
const PASS_DOMAINS = PRESET_GROUPS.flatMap((g) => g.items).find((p) => p.domains.includes(site))?.domains || [site];
// So do its spins: one guaranteed spin a day and one cooldown for the site, not one for each of its addresses.
const spinKey = PASS_DOMAINS[0];
const SLICES = [
  { label: "slicePass", icon: "🔓", deg: 18, c: ["#ffd36b", "#f0a020"], win: true },
  { label: "sliceWork", icon: "😤", deg: 49.7, c: ["#7c5cff", "#4b2fd0"], msg: "wheelMsgWork", leave: true },
  { label: "slicePush", icon: "💪", deg: 49.7, c: ["#ff5c8a", "#c2245a"], msg: "wheelMsgPush" },
  { label: "sliceWater", icon: "💧", deg: 49.7, c: ["#5a3fd0", "#2e1d8a"], msg: "wheelMsgWater" },
  { label: "sliceAgain", icon: "🔁", deg: 49.7, c: ["#e0457a", "#9c1c48"], msg: "wheelMsgAgain", again: true },
  { label: "sliceNo", icon: "🦉", deg: 49.7, c: ["#8a6cff", "#5a3fd0"], msg: "wheelMsgNo" },
  { label: "sliceStep", icon: "📝", deg: 49.7, c: ["#d9467a", "#8e1f47"], msg: "wheelMsgStep" },
  { label: "sliceNothing", icon: "🫠", deg: 43.8, c: ["#3a2f6b", "#1f1840"], msg: "wheelMsgNothing" },
];

// The pass slice stays thin, but the wheel is tilted in the user's favour:
// the first spin of the day on this site always wins, later ones win 25% of the time.
const passOdds = (spinsDone) => (spinsDone === 0 ? 1 : 0.25);
async function spinsToday() {
  const { spinDay = {} } = await chrome.storage.local.get("spinDay");
  return spinDay.key === todayKey() ? spinDay.counts[spinKey] || 0 : 0;
}
async function countSpin() {
  const { spinDay = {} } = await chrome.storage.local.get("spinDay");
  const day = spinDay.key === todayKey() ? spinDay : { key: todayKey(), counts: {} };
  day.counts[spinKey] = (day.counts[spinKey] || 0) + 1;
  await chrome.storage.local.set({ spinDay: day });
}

// "WHEEL {of} FREEDOM": the part in braces is the small one.
$("wheel-title").replaceChildren(...t("wheelTitle").split(/[{}]/).map((part, i) => {
  if (i % 2 === 0) return part;
  const small = document.createElement("span");
  small.textContent = part;
  return small;
}));
const wheel = $("wheel"), result = $("wheel-result"), spinBtn = $("wheel-spin"), flapper = $("flapper");
let rotation = 0, spinning = false, freeSpin = false, audio;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rad = (d) => (d * Math.PI) / 180;
const pt = (deg, r) => [Math.sin(rad(deg)) * r, -Math.cos(rad(deg)) * r];

// Builds an SVG element without parsing markup.
function svg(tag, attrs = {}, kids = []) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

function drawWheel() {
  let a = 0;
  const grads = [], body = [], pegs = [];
  SLICES.forEach((s, i) => {
    const [x1, y1] = pt(a, 100), [x2, y2] = pt(a + s.deg, 100), mid = a + s.deg / 2;
    grads.push(svg("radialGradient", { id: `sg${i}`, cx: 0, cy: 0, r: 100, gradientUnits: "userSpaceOnUse" }, [
      svg("stop", { offset: "0.25", "stop-color": s.c[0] }),
      svg("stop", { offset: "1", "stop-color": s.c[1] }),
    ]));
    body.push(svg("path", { class: "slice", "data-i": i, d: `M0 0 L${x1} ${y1} A100 100 0 0 1 ${x2} ${y2} Z`, fill: `url(#sg${i})`, stroke: "#ffd36b", "stroke-opacity": ".55", "stroke-width": ".8" }));
    const flip = mid > 180 ? 90 : -90, [ix, iy] = pt(mid, 88), [tx, ty] = pt(mid, 51);
    body.push(svg("text", { class: "ico", x: ix, y: iy, transform: `rotate(${mid} ${ix} ${iy})` }, [s.icon]));
    body.push(svg("text", { class: `lbl${s.win ? " jackpot" : ""}`, x: tx, y: ty, transform: `rotate(${mid + flip} ${tx} ${ty})` }, [t(s.label)]));
    const [px, py] = pt(a, 96);
    pegs.push(svg("circle", { cx: px, cy: py, r: "2.6", fill: "url(#gold)", stroke: "#5a3a00", "stroke-width": ".4" }));
    a += s.deg;
  });
  const bulbs = [];
  for (let i = 0; i < 24; i++) { const [bx, by] = pt(i * 15, 111); bulbs.push(svg("circle", { class: "bulb", style: `--i:${i}`, cx: bx, cy: by, r: "3.4" })); }
  wheel.replaceChildren(
    svg("defs", {}, [...grads,
      svg("linearGradient", { id: "gold", x1: 0, y1: 0, x2: 1, y2: 1 }, [
        svg("stop", { offset: "0", "stop-color": "#fff2b0" }),
        svg("stop", { offset: ".45", "stop-color": "#ffcc4d" }),
        svg("stop", { offset: "1", "stop-color": "#a86b00" }),
      ])]),
    svg("circle", { r: 118, fill: "#2a0f3a" }),
    svg("circle", { r: 116, fill: "none", stroke: "url(#gold)", "stroke-width": 8 }),
    svg("g", { class: "bulbs" }, bulbs),
    svg("g", { id: "rotor" }, [...body, ...pegs, svg("circle", { r: 101, fill: "none", stroke: "url(#gold)", "stroke-width": 3 })]),
    svg("circle", { r: 22, fill: "url(#gold)" }),
    svg("circle", { r: 18, fill: "#1b0f2e" }),
  );
}

// --- tiny synth (no sound files) ---
function ctx() { return (audio ||= new AudioContext()); }
function tone(freq, dur, type = "square", vol = 0.05, when = 0) {
  const a = ctx(), o = a.createOscillator(), g = a.createGain(), t = a.currentTime + when;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur);
}
const clickTick = () => tone(1800, 0.03, "square", 0.04);
const fanfare = () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.35, "triangle", 0.08, i * 0.11));
const wahwah = () => [392, 370, 349, 294].forEach((f, i) => tone(f, 0.38, "sawtooth", 0.03, i * 0.32));

async function cooldownLeft() {
  const { spins = {} } = await chrome.storage.local.get("spins");
  return Math.max(0, (spins[spinKey] || 0) + COOLDOWN_MIN * 60000 - Date.now());
}

async function openWheel() {
  drawWheel();
  $("wheel-modal").hidden = false;
  document.querySelector("main").inert = true; // keyboard and screen readers stay inside the wheel
  $("cutscene").hidden = true; wheel.parentElement.hidden = false;
  if (FORCE_WIN) { // TEST ONLY (remove before publishing)
    await chrome.storage.local.remove("spins");
    spinBtn.disabled = false; spinBtn.hidden = false;
    result.textContent = "🧪 TEST MODE: this spin will win.";
    return;
  }
  // A "Spin again" that was won and not used yet is still owed, whatever the cooldown says.
  const left = freeSpin ? 0 : await cooldownLeft();
  spinBtn.disabled = left > 0;
  result.textContent = left > 0 ? t("wheelWait", Math.ceil(left / 60000)) : t("wheelReady");
}

function setRotor(deg) { $("rotor").setAttribute("transform", `rotate(${deg})`); }

async function spin() {
  if (spinning || (!freeSpin && !FORCE_WIN && (await cooldownLeft()) > 0)) return;
  spinning = true; spinBtn.disabled = true; ctx().resume();
  $("wheel-modal").classList.add("spinning");
  $("laugh").classList.remove("pop");
  wheel.querySelectorAll(".slice.hit").forEach((s) => s.classList.remove("hit"));
  result.textContent = t("wheelSpinning");
  if (!freeSpin) {
    const { spins = {} } = await chrome.storage.local.get("spins");
    spins[spinKey] = Date.now();
    await chrome.storage.local.set({ spins });
  }
  freeSpin = false;
  const odds = passOdds(await spinsToday());
  await countSpin();
  // Decide the outcome first, then aim the wheel at a random spot inside it.
  const passDeg = SLICES[0].deg;
  const target = FORCE_WIN || Math.random() < odds
    ? 2 + Math.random() * (passDeg - 4)                  // somewhere inside the pass slice
    : passDeg + 1 + Math.random() * (360 - passDeg - 2); // anywhere else
  const r = (360 - target + 360 - (rotation % 360)) % 360;
  // People who asked their system for less motion get a short turn in place of the long spin.
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const start = rotation, total = (calm ? 0 : 360 * 7) + r, dur = calm ? 400 : 6500;
  const ease = (t) => 1 - Math.pow(1 - t, 4.2); // long, suspenseful crawl at the end
  const pegsAt = []; let a = 0; for (const s of SLICES) { pegsAt.push(a); a += s.deg; }
  let lastPeg = null, t0 = performance.now();
  await new Promise((done) => {
    const frame = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      rotation = start + total * ease(t);
      setRotor(rotation);
      const under = (360 - (rotation % 360)) % 360; // wheel angle under the pointer
      const peg = pegsAt.filter((p) => p <= under).length;
      if (lastPeg !== null && peg !== lastPeg) { clickTick(); flapper.classList.remove("kick"); void flapper.offsetWidth; flapper.classList.add("kick"); }
      lastPeg = peg;
      t < 1 ? requestAnimationFrame(frame) : done();
    };
    requestAnimationFrame(frame);
  });
  $("wheel-modal").classList.remove("spinning");
  spinning = false;
  land((360 - (rotation % 360)) % 360);
}

function land(angle) {
  let a = 0;
  const i = SLICES.findIndex((x) => (a += x.deg) > angle), s = SLICES[i < 0 ? SLICES.length - 1 : i];
  wheel.querySelector(`.slice[data-i="${SLICES.indexOf(s)}"]`).classList.add("hit");
  if (s.win) return jackpot();
  result.textContent = `${s.icon} ${t(s.msg)}`;
  wahwah();
  $("laugh").classList.add("pop");
  if (s.again) { freeSpin = true; spinBtn.disabled = false; spinBtn.textContent = t("spinAgainBtn"); }
  else spinBtn.textContent = t("spinBtn");
  if (s.leave) setTimeout(() => $("back").click(), 2200);
}

// The impossible happened: fanfare, Lucky the fox nets Hoot, then a real 5-minute pass.
async function jackpot() {
  fanfare();
  $("wheel-modal").classList.add("jackpot");
  result.textContent = t("wheelJackpot");
  await sleep(1800);
  wheel.parentElement.hidden = true;
  spinBtn.hidden = true;
  const v = $("cutscene"); v.hidden = false; v.currentTime = 0;
  result.textContent = t("wheelLucky");
  // A cutscene that fails to load, refuses to play or stalls must never swallow
  // the pass that was just won: skip it and carry on.
  const finished = new Promise((r) => ["ended", "error"].forEach((ev) => v.addEventListener(ev, r, { once: true })));
  try { await v.play(); await Promise.race([finished, sleep(CUTSCENE_MAX_MS)]); } catch (e) { console.warn("cutscene skipped", e); }
  const { passes = {} } = await chrome.storage.local.get("passes");
  const until = Date.now() + PASS_MINUTES * 60000;
  for (const d of PASS_DOMAINS) passes[d] = until;
  await chrome.storage.local.set({ passes });
  result.textContent = tn("wheelWon", PASS_MINUTES, PASS_MINUTES, site);
  for (let k = 0; k < 15 && !(await rulesLifted()); k++) await sleep(200); // wait until the background has lifted the block
  location.href = cameFrom;
}

if (!target) $("wheel-open").hidden = true;
init();
$("wheel-open").addEventListener("click", async () => { await openWheel(); spinBtn.disabled ? $("wheel-close").focus() : spinBtn.focus(); });
function closeWheel() {
  if (spinning || $("wheel-modal").hidden) return;
  $("wheel-modal").hidden = true;
  document.querySelector("main").inert = false;
  $("wheel-open").focus();
}
$("wheel-close").addEventListener("click", closeWheel);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeWheel();
  // Tab goes round the wheel's buttons instead of leaving the page for the browser's toolbar.
  if (e.key === "Tab" && !$("wheel-modal").hidden) {
    const stops = [...$("wheel-modal").querySelectorAll("button")].filter((b) => !b.disabled && !b.hidden && b.offsetParent);
    if (!stops.length) return;
    const i = stops.indexOf(document.activeElement), n = stops.length;
    e.preventDefault();
    stops[i < 0 ? 0 : (i + (e.shiftKey ? n - 1 : 1)) % n].focus();
  }
});
spinBtn.addEventListener("click", spin);
