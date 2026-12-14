// Buttons that stay chosen (Always / Schedule, 25 min, days, daily limit, quick-add chips, 7 days) show it with a class.
// Screen readers can't see a class, so mirror it into aria-pressed whenever it changes.

const TOGGLES = ".seg button, .days button, .limit-row button, button.chip";
const sync = (b) => {
  if (!b.matches(TOGGLES) || b.classList.contains("allowed")) return;
  b.setAttribute("aria-pressed", String(b.classList.contains("sel") || b.classList.contains("on")));
};

export function mirrorPressed(root = document.body) {
  root.querySelectorAll(TOGGLES).forEach(sync);
  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === "attributes") sync(c.target);
      else for (const n of c.addedNodes) if (n.nodeType === 1) { if (n.matches(TOGGLES)) sync(n); n.querySelectorAll(TOGGLES).forEach(sync); }
    }
  }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
}
