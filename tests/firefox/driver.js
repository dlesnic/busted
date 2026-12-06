// Runs inside the Firefox test build, as an extension page, and reports to tests/firefox.mjs.
// It can call chrome.* like the popup does, and reach the DOM of Busted's other pages (same origin).
const PORT = 8947;
const report = (o) => fetch(`http://127.0.0.1:${PORT}/log`, { method: "POST", body: JSON.stringify(o) }).catch(() => {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, what) => { if (!c) throw new Error(`failed: ${what}`); };
const eq = (a, b, what = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
async function waitFor(fn, what, timeout = 8000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = String(e); } await sleep(100); }
  throw new Error(`timed out: ${what} (last: ${JSON.stringify(last)})`);
}

const me = await chrome.tabs.getCurrent();
const site = (domain, extra = {}) => ({ id: domain, domain, enabled: true, schedule: null, ...extra });
const web = (host, path = "/") => `http://${host}:${PORT}${path}`;
// Without the twin each rule has for the same host written with a final dot ("youtube.com.").
const rules = async () => (await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.condition.urlFilter).filter((f) => !/^\|\|[^/^]*\.[/^]/.test(f)).sort().join();
const setStore = (o) => chrome.storage.local.set(o);
const open = async (url) => (await chrome.tabs.create({ url })).id;
const tab = (id) => chrome.tabs.get(id);
const blockedUrl = chrome.runtime.getURL("blocked/blocked.html");
const onBlockedPage = async (id, name) => { const u = (await tab(id)).url || ""; return u.startsWith(blockedUrl) && u.includes(`site=${encodeURIComponent(name)}`); };
const loaded = async (id, host) => (await tab(id)).title === `OK ${host}:${PORT}`;
/** The window of one of Busted's own pages that is open in a tab. */
const view = async (id) => { const u = (await tab(id)).url; return chrome.extension.getViews({ type: "tab" }).find((w) => w.location.href === u); };
const ready = (id) => waitFor(async () => { const w = await view(id); return w?.document.body?.dataset.ready ? w : null; }, "Busted page ready");

async function reset() {
  for (const t of await chrome.tabs.query({})) if (t.id !== me.id) await chrome.tabs.remove(t.id).catch(() => {});
  await chrome.storage.local.clear();
  await waitFor(async () => (await rules()) === "", "rules cleared");
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("manifest: the Firefox package asks for webNavigation and not for favicon", async () => {
  const m = chrome.runtime.getManifest();
  ok(m.permissions.includes("webNavigation") && !m.permissions.includes("favicon"), `permissions: ${m.permissions}`);
  ok(!m.host_permissions?.length, "no access to websites");
  eq(m.browser_specific_settings.gecko.id, "busted@gotbusted.app", "add-on ID");
});

test("text: the Firefox package names Firefox, not Chrome", async () => {
  const text = chrome.i18n.getMessage("lockMore");
  ok(text.includes("Firefox") && !text.includes("Chrome"), `lock text: ${text.slice(-60)}`);
});

test("block: a new tab on a blocked site shows the blocked page", async () => {
  await setStore({ sites: [site("blockme.test")] });
  await waitFor(async () => (await rules()) === "||blockme.test^", "rule");
  const id = await open(web("blockme.test", "/some/path?x=1"));
  await waitFor(() => onBlockedPage(id, "blockme.test"), "blocked page shown");
  const u = new URL((await tab(id)).url);
  eq(u.searchParams.get("url"), web("blockme.test", "/some/path?x=1"), "the address rides along");
  const w = await ready(id);
  eq(w.document.getElementById("site").textContent, "blockme.test", "site name on the page");
});

test("block: a tab already on another site is caught when it goes to a blocked one", async () => {
  await setStore({ sites: [site("blockme.test")] });
  await waitFor(async () => (await rules()) === "||blockme.test^", "rule");
  const id = await open(web("fine.test"));
  await waitFor(() => loaded(id, "fine.test"), "other site loads");
  await chrome.tabs.update(id, { url: web("blockme.test") });
  await waitFor(() => onBlockedPage(id, "blockme.test"), "blocked page shown");
});

test("block: adding a site sends tabs that are already on it to the blocked page", async () => {
  const id = await open(web("later.test"));
  await waitFor(() => loaded(id, "later.test"), "site loads before it is blocked");
  await setStore({ sites: [site("later.test")] });
  await waitFor(() => onBlockedPage(id, "later.test"), "open tab kicked");
});

test("focus: when the session ends, the blocked tab goes back to the site by itself", async () => {
  await setStore({ focus: { start: Date.now(), until: Date.now() + 4000, mode: "all" } });
  await waitFor(async () => (await rules()).includes("|http"), "block-everything rule");
  const id = await open(web("fine.test", "/deep/page?x=1"));
  await waitFor(() => onBlockedPage(id, "fine.test"), "blocked during the session");
  await waitFor(async () => (await tab(id)).url === web("fine.test", "/deep/page?x=1") && loaded(id, "fine.test"), "tab is back where it was", 15000);
});

test("path: only that part of the site is blocked, also when the page changes its own address", async () => {
  await setStore({ sites: [site("vid.test", { path: "/shorts" })] });
  await waitFor(async () => (await rules()) === "||vid.test/shorts^", "rule");
  const a = await open(web("vid.test", "/watch"));
  await waitFor(() => loaded(a, "vid.test"), "the rest of the site loads");
  const b = await open(web("vid.test", "/shorts/abc"));
  await waitFor(() => onBlockedPage(b, "vid.test/shorts"), "that part is blocked");
  const c = await open(web("vid.test", "/spa"));
  await waitFor(() => onBlockedPage(c, "vid.test/shorts"), "caught after the page moved itself to /shorts");
});

test("focus: block everything stops other sites and lets the allowed one load", async () => {
  await setStore({ focusAllow: ["allowed.test"], focus: { until: Date.now() + 60000, mode: "all" } });
  await waitFor(async () => (await rules()).includes("|http"), "block-everything rule");
  const a = await open(web("random.test"));
  await waitFor(() => onBlockedPage(a, "random.test"), "other site blocked");
  const b = await open(web("allowed.test"));
  await waitFor(() => loaded(b, "allowed.test"), "allowed site loads");
});

test("pass: a site with a running pass loads", async () => {
  await setStore({ sites: [site("passy.test")], passes: { "passy.test": Date.now() + 60000 } });
  await sleep(400);
  const id = await open(web("passy.test"));
  await waitFor(() => loaded(id, "passy.test"), "site loads during the pass");
});

test("blocked page: icons work without Chrome's icon cache, and Back to work opens a new tab", async () => {
  await setStore({ sites: [site("blockme.test"), site("youtube.com")] });
  await waitFor(async () => (await rules()) === "||blockme.test^,||youtube.com^", "rules");
  const id = await open(web("blockme.test"));
  await waitFor(() => onBlockedPage(id, "blockme.test"), "blocked page shown");
  const w = await ready(id);
  const icon = w.document.getElementById("site-icon");
  ok(icon.src.startsWith("data:image/svg+xml,") && decodeURIComponent(icon.src).includes(">B<"), `letter icon: ${icon.src.slice(0, 60)}`);
  await waitFor(() => icon.complete && icon.naturalWidth > 0, "the letter icon is drawn");
  const before = (await chrome.tabs.query({})).map((t) => t.id);
  w.document.getElementById("back").click();
  await waitFor(async () => !(await chrome.tabs.query({})).some((t) => t.id === id), "blocked tab closed");
  const fresh = (await chrome.tabs.query({})).filter((t) => !before.includes(t.id));
  eq(fresh.length, 1, "one new tab opened");
  ok(/^about:(newtab|home|blank)$/.test(fresh[0].url), `it is the new tab page: ${fresh[0].url}`);
});

test("popup: adding a site works, and the list shows a bundled icon or a letter", async () => {
  const f = document.createElement("iframe"); f.src = chrome.runtime.getURL("popup/popup.html"); f.style.cssText = "width:380px;height:640px"; document.body.append(f);
  try {
    const d = await waitFor(() => f.contentDocument?.querySelector("#add-form button[type=submit]") && f.contentDocument, "popup loaded");
    const add = async (name) => { d.getElementById("domain").value = name; d.querySelector("#add-form button[type=submit]").click(); };
    await add("example.test");
    await waitFor(async () => ((await chrome.storage.local.get("sites")).sites || []).map((s) => s.domain).join() === "example.test", "site saved");
    await waitFor(async () => (await rules()) === "||example.test^", "rule made");
    await add("youtube.com");
    const icons = await waitFor(() => { const i = [...d.querySelectorAll(".item .fav")].map((x) => x.src); return i.length === 2 && i; }, "two rows");
    ok(icons.some((s) => s.startsWith("data:image/svg+xml,") && decodeURIComponent(s).includes(">E<")), `letter for example.test: ${icons.map((s) => s.slice(0, 40))}`);
    ok(icons.some((s) => s.includes("/icons/sites/youtube.com.png")), "bundled icon for youtube.com");
  } finally { f.remove(); }
});

test("pages: Settings and Insights open without errors, and the review link goes to Mozilla's store", async () => {
  for (const page of ["settings/settings.html", "dashboard/dashboard.html"]) {
    const id = await open(chrome.runtime.getURL(page));
    const w = await ready(id);
    ok(w.document.body.innerText.trim().length > 50, `${page} has content`);
  }
  const { reviewUrl } = await import("../lib/browser.js");
  eq(reviewUrl(), "https://addons.mozilla.org/firefox/addon/busted%40gotbusted.app/reviews/", "review link");
});

test("insights: time on the page in front is tracked for the right site", async () => {
  await setStore({ insights: { on: true, since: Date.now() } });
  const id = await open(web("news.test"));
  await waitFor(() => loaded(id, "news.test"), "site loads");
  await waitFor(async () => (await chrome.storage.session.get("track")).track?.site === "news.test", "tracking news.test");
});

const errors = [];
addEventListener("error", (e) => errors.push(String(e.message)));
addEventListener("unhandledrejection", (e) => errors.push(String(e.reason)));
const only = new URLSearchParams(location.search).get("only") || "";
let failed = 0;
for (const [name, fn] of tests) {
  if (only && !name.includes(only)) continue;
  const t0 = Date.now();
  try { await reset(); await fn(); await report({ name, pass: true, ms: Date.now() - t0 }); }
  catch (e) { failed++; await report({ name, pass: false, error: String(e.message || e) }); }
}
await reset().catch(() => {});
await report({ done: true, failed, errors });
