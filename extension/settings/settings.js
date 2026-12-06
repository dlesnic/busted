// Settings: the only place where Insights can be turned off and its data deleted. Also the lock and backups.
import { makeBackup, MAX_BACKUP_BYTES, readBackup } from "../lib/backup.js";
import { DAY_PREFIX, turnOn } from "../lib/insights.js";
import { localize, t, tn } from "../lib/i18n.js";
import { changesLocked } from "../lib/lock.js";
import { mountLock } from "../lib/lock-ui.js";
import { reviewUrl } from "../lib/rate.js";
import { focusActive, todayKey } from "../lib/shared.js";

localize();
const $ = (id) => document.getElementById(id);
const box = document.getElementById("ins-switch");
const wipe = document.getElementById("wipe");
const setWipe = (text) => { wipe.textContent = text; };
let armed = null; // deleting needs a second click within 5 seconds

async function load() {
  const { insights } = await chrome.storage.local.get("insights");
  box.checked = !!insights?.on;
  document.body.dataset.ready = "1";
}

box.addEventListener("change", async () => {
  const on = box.checked;
  const { insights } = await chrome.storage.local.get("insights");
  await chrome.storage.local.set({ insights: on ? turnOn(insights) : { ...insights, on: false } });
});

wipe.addEventListener("click", async () => {
  if (!armed) {
    setWipe(t("deleteAgain"));
    armed = setTimeout(() => { armed = null; setWipe(t("deleteAll")); }, 5000);
    return;
  }
  clearTimeout(armed);
  armed = null;
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(["tries", "stats", ...Object.keys(all).filter((k) => k.startsWith(DAY_PREFIX))]);
  setWipe(t("deleted"));
});

chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.insights) load(); });

// After this, the popup doesn't ask for a review again.
$("review").addEventListener("click", async () => {
  const { rate } = await chrome.storage.local.get("rate");
  await chrome.storage.local.set({ rate: { since: Date.now(), ...rate, answer: "yes" } });
  chrome.tabs.create({ url: reviewUrl() });
});
$("feedback").addEventListener("click", () => chrome.tabs.create({ url: "https://gotbusted.app/support/" }));

// --- lock and backup ---
let now = { lock: null, focus: null, sites: [] }; // what is stored
let pending = null; // a backup that was read and is waiting for a yes
const read = async () => (now = { sites: [], ...(await chrome.storage.local.get(["lock", "focus", "sites"])) });
/** A backup replaces the list, so it can't be loaded while the list can't be changed. */
const listFixed = () => changesLocked(now.lock) || focusActive(now.focus);

function ask(message, backup = null) {
  pending = backup;
  $("backup-box").hidden = !message;
  $("backup-msg").textContent = message;
  $("backup-go").hidden = $("backup-no").hidden = !backup;
}

function show() {
  const locked = changesLocked(now.lock);
  $("lock-mode").disabled = $("lock-minutes").disabled = locked;
  $("backup-load").disabled = listFixed();
  $("backup-load").title = !listFixed() ? "" : locked ? t("backupLocked") : t("backupFocus");
  if (pending && listFixed()) ask("");
}

function showLock() {
  $("lock-mode").value = now.lock?.mode || "off";
  $("lock-wait").hidden = now.lock?.mode !== "wait";
  $("lock-minutes").value = now.lock?.minutes || 5;
  show();
}

async function saveLock() {
  const mode = $("lock-mode").value, minutes = Number($("lock-minutes").value);
  await read();
  if (!changesLocked(now.lock)) {
    if (mode === "off") await chrome.storage.local.remove("lock");
    else await chrome.storage.local.set({ lock: mode === "wait" ? { mode, minutes } : { mode } });
    await read();
  }
  showLock();
}
$("lock-mode").addEventListener("change", saveLock);
$("lock-minutes").addEventListener("change", saveLock);

$("backup-save").addEventListener("click", async () => {
  const url = URL.createObjectURL(new Blob([makeBackup(await chrome.storage.local.get(null))], { type: "application/json" }));
  Object.assign(document.createElement("a"), { href: url, download: `busted-backup-${todayKey()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
$("backup-load").addEventListener("click", () => $("backup-file").click());
$("backup-file").addEventListener("change", async () => {
  const [file] = $("backup-file").files;
  if (!file) return;
  try {
    if (file.size > MAX_BACKUP_BYTES) throw new Error(t("backupWrong"));
    const backup = readBackup(await file.text());
    await read();
    if (listFixed()) ask("");
    else ask(t("backupAsk", now.sites.length, backup.sites.length), backup);
  } catch (e) {
    ask(e.message);
  }
  $("backup-file").value = ""; // so the same file can be picked again
});
$("backup-no").addEventListener("click", () => ask(""));
$("backup-go").addEventListener("click", async () => {
  const backup = pending;
  await read();
  if (!backup || listFixed()) return show();
  await chrome.storage.local.set(backup);
  ask(tn("backupDone", backup.sites.length));
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !(changes.lock || changes.focus || changes.sites)) return;
  await read();
  if (changes.lock) showLock(); else show();
});
setInterval(show, 1000); // the lock and focus sessions also end by themselves

await read();
showLock();
await mountLock($("lock-bar"), show);
load();
