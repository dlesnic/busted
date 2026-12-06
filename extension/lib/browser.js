// The few places where Chrome and Firefox differ.

export const isFirefox = () => chrome.runtime.getURL("").startsWith("moz-extension:");

/** A small picture with the site's first letter, for browsers that have no icon cache. */
function letterIcon(domain) {
  const letter = (String(domain).replace(/^www\./, "").match(/[\p{L}\p{N}]/u)?.[0] || "?").toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="8" fill="#3a3550"/><text x="16" y="22" font-family="system-ui,sans-serif" font-size="17" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

/** The icon of a site. Chrome serves it from its own local cache. Firefox has no such cache, so it gets a letter. */
export function faviconUrl(domain) {
  if (isFirefox()) return letterIcon(domain);
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", `https://${domain}`);
  u.searchParams.set("size", "32");
  return u.toString();
}

// Busted's id in the Chrome Web Store. A copy loaded from this folder gets another id, and a link built from that one leads nowhere.
const CHROME_STORE_ID = "hboldmfdfgijnjjndagdnalehfjngphg";

/** Busted's reviews in the store of this browser. */
export const reviewUrl = () => isFirefox()
  ? `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(chrome.runtime.id)}/reviews/`
  : `https://chromewebstore.google.com/detail/${CHROME_STORE_ID}/reviews`;

/** Send this tab to the browser's new tab page. Firefox doesn't let an extension load that page into a tab, so open a new one and close this. */
export async function goToNewTab(tab) {
  if (!isFirefox()) return chrome.tabs.update(tab.id, { url: "chrome://newtab/" });
  await chrome.tabs.create({ index: tab.index, windowId: tab.windowId });
  return chrome.tabs.remove(tab.id);
}
