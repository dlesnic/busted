// Test build only (added by tests/firefox.mjs): opens the page that runs the tests inside the extension.
// Firefox stops an idle background script and starts it again on the next event, and this file runs each time.
// Open the test page only once, or two runs share the same block list and trip over each other.
const driver = chrome.runtime.getURL("test/driver.html");
chrome.tabs.query({}).then((tabs) => {
  if (!tabs.some((t) => t.url?.startsWith(driver))) chrome.tabs.create({ url: driver });
});
