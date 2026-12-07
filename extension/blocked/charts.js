// The charts on the blocked page: time, tries and hours for this site. Everything is read from this browser's storage.
import { siteOf } from "../lib/categories.js";
import { DAY_PREFIX, fmt, lastDays, niceMax, siteCharts, turnOn } from "../lib/insights.js";
import { dayName, t, tn } from "../lib/i18n.js";

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const TABS = ["time", "tries", "hours"];
const hh = (h) => `${String(h).padStart(2, "0")}:00`;
const minutes = (m) => fmt(m * 60);
const triesText = (n) => tn("tries", n);

let tab = "time", asTable = false, charts = null, whole = "";
const inSite = (note) => (whole ? t("allOfSite", whole, note) : note);

const chartDay = (key, i) => {
  if (i === 6) return t("todayCap");
  const [y, m, d] = key.split("-").map(Number);
  return dayName(new Date(y, m - 1, d).getDay());
};

/** What the open tab shows: the main number, a note, the bars and how to write their values. */
function view() {
  const { keys, time, tries, hours } = charts;
  const names = keys.map(chartDay);
  if (tab === "tries") {
    return { big: triesText(tries.values[6]), note: t("triesNote", tries.total), values: tries.values, names, axis: names, text: triesText, unit: "count" };
  }
  if (tab === "hours") {
    return {
      big: hours.peak === null ? t("noDataYet") : t("range", hh(hours.peak), hh(hours.peak + 2)),
      note: hours.peak === null ? "" : inSite(t("busiest")),
      values: hours.values, names: hours.values.map((_, h) => t("range", hh(h), hh(h + 1))),
      axis: [0, 6, 12, 18, 24].map(hh), text: minutes, unit: "min",
    };
  }
  const c = time.change;
  const note = c === null ? t("last7") : c === 0 ? t("last7Same") : t(c < 0 ? "last7Less" : "last7More", minutes(Math.abs(c)));
  return { big: minutes(time.total), note: inSite(note), values: time.values, names, axis: names, text: minutes, unit: "min" };
}

function drawTable(v, valueText) {
  const box = el("div", "numbers"), table = el("table");
  box.tabIndex = 0;
  v.values.forEach((n, i) => {
    const row = el("tr"), th = el("th", "", v.names[i]);
    th.scope = "row";
    row.append(th, el("td", "", valueText(n)));
    table.append(row);
  });
  box.append(table);
  $("chart-view").replaceChildren(box);
}

function axisOf(v) {
  const axis = el("div", tab === "hours" ? "axis hours" : "axis");
  v.axis.forEach((name) => axis.append(el("span", name === t("todayCap") ? "now" : "", name)));
  return axis;
}

function drawBars(v, valueText) {
  const plot = el("div", "plot"), tip = el("div", "tip"), cols = [];
  const max = niceMax(v.values, v.unit);
  tip.hidden = true;
  plot.append(el("span", "max", v.text(max)));
  v.values.forEach((n, i) => {
    const col = el("button", "col"), bar = el("i"), part = ((n || 0) / max) * 100;
    col.type = "button";
    bar.style.height = `${part}%`;
    col.setAttribute("aria-label", `${v.names[i]}: ${valueText(n)}`);
    col.tabIndex = i === v.values.length - 1 ? 0 : -1; // one Tab stop, then the arrow keys
    col.append(bar);
    const show = () => {
      tip.replaceChildren(el("b", "", valueText(n)), v.names[i]);
      tip.hidden = false;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.max(half, Math.min(plot.clientWidth - half, col.offsetLeft + col.offsetWidth / 2))}px`;
      tip.style.bottom = `${part + 6}%`;
    };
    const hide = () => { tip.hidden = true; };
    for (const ev of ["pointerenter", "focus", "click"]) col.addEventListener(ev, show);
    for (const ev of ["pointerleave", "blur"]) col.addEventListener(ev, hide);
    col.addEventListener("keydown", (e) => {
      const next = cols[i + ({ ArrowLeft: -1, ArrowRight: 1 }[e.key] || NaN)];
      if (!next) return;
      e.preventDefault();
      col.tabIndex = -1; next.tabIndex = 0; next.focus();
    });
    cols.push(col);
    plot.append(col);
  });
  plot.append(tip);
  $("chart-view").replaceChildren(plot, axisOf(v));
}

/** Nothing saved yet: faint outlines where the bars will be, and a line that says so. They are not data, so none of them can be focused or read out. */
const ghostHeight = (i, n) => (n > 7 ? 18 + Math.round(55 * Math.abs(Math.sin(i * 0.9 + 1))) : [38, 62, 30, 78, 50, 66, 22][i]);
function drawGhost(v) {
  const plot = el("div", "plot ghost"), none = el("div", "none"), text = el("div");
  v.values.forEach((_, i) => {
    const col = el("span", "col"), bar = el("i");
    col.setAttribute("aria-hidden", "true");
    bar.style.height = `${ghostHeight(i, v.values.length)}%`;
    col.append(bar);
    plot.append(col);
  });
  // The hours tab already says "No data yet" as its main number.
  if (tab !== "hours") text.append(el("b", "", t("chartEmpty")));
  text.append(t(tab === "hours" ? "chartEmptyHours" : "chartEmptyWeek"));
  none.append(text);
  plot.append(none);
  $("chart-view").replaceChildren(plot, axisOf(v));
}

function draw() {
  const v = view();
  const valueText = (n) => (n === null ? t("noData") : v.text(n));
  $("chart-big").textContent = v.big;
  $("chart-note").textContent = v.note;
  $("chart-numbers").textContent = asTable ? t("showChart") : t("showNumbers");
  for (const b of document.querySelectorAll("[data-tab]")) {
    const on = b.dataset.tab === tab;
    b.setAttribute("aria-selected", on);
    b.tabIndex = on ? 0 : -1;
  }
  const empty = v.values.every((n) => !n);
  $("chart-numbers").hidden = empty;
  (empty ? drawGhost : asTable ? drawTable : drawBars)(v, valueText);
}

/** Show the charts while Insights is on, or the offer to turn it on. `key` is the list entry, for example "youtube.com/shorts". */
export async function initCharts(target, key) {
  const site = siteOf(target.domain);
  // Time is saved for the whole site, so say so when only a part or a subdomain of it is blocked.
  whole = site === key ? "" : site;
  async function load() {
    const now = new Date(), dayKeys = lastDays(14, now).map((d) => DAY_PREFIX + d);
    const got = await chrome.storage.local.get(["insights", "tries", ...dayKeys]);
    const on = !!got.insights?.on;
    $("charts").hidden = !on;
    $("offer").hidden = on;
    if (!on) return;
    const days = Object.fromEntries(dayKeys.filter((k) => got[k]).map((k) => [k.slice(DAY_PREFIX.length), got[k]]));
    charts = siteCharts({ days, tries: got.tries, since: got.insights.since || now.getTime(), site, key, now });
    draw();
  }
  $("offer-on").addEventListener("click", async () => {
    const { insights } = await chrome.storage.local.get("insights");
    await chrome.storage.local.set({ insights: turnOn(insights) });
  });
  document.querySelector(".tabs").addEventListener("click", (e) => {
    if (e.target.dataset.tab) { tab = e.target.dataset.tab; draw(); }
  });
  document.querySelector(".tabs").addEventListener("keydown", (e) => {
    const step = { ArrowLeft: 2, ArrowRight: 1 }[e.key];
    if (!step) return;
    tab = TABS[(TABS.indexOf(tab) + step) % TABS.length];
    draw();
    document.querySelector(`[data-tab="${tab}"]`).focus();
  });
  $("chart-numbers").addEventListener("click", () => { asTable = !asTable; draw(); });
  chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.insights) load(); });
  await load();
}
