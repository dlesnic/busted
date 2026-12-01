// The bar that shows the lock and opens it. Used in the popup and on the Settings page.
import { t } from "./i18n.js";
import { askToOpen, closeLock, lockState, OPEN_MS, openWithCode, randomCode } from "./lock.js";

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Draws the bar into `root` and keeps it up to date. Calls onChange(lock) when the lock changes, or opens or closes by itself. */
export async function mountLock(root, onChange) {
  let lock, code = "", drawn = "";
  const save = (next) => chrome.storage.local.set({ lock: next });
  const button = (text, fn) => { const b = el("button", "", text); b.type = "button"; b.addEventListener("click", fn); return b; };

  function codeForm() {
    const form = el("form", "lock-form"), input = el("input", "lock-input"), hint = el("p", "lock-hint", t("lockType"));
    input.autocomplete = "off"; input.spellcheck = false;
    input.setAttribute("aria-label", t("lockCode"));
    for (const ev of ["paste", "drop"]) input.addEventListener(ev, (e) => e.preventDefault());
    const go = el("button", "", t("lockUnlock"));
    form.append(hint, el("div", "lock-code", code), input, go, button(t("cancel"), () => { code = ""; draw(); }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const open = openWithCode(lock, code, input.value);
      if (!open) { hint.textContent = t("lockWrong"); input.select(); return; }
      code = "";
      save(open);
    });
    root.replaceChildren(form);
    input.focus();
  }

  /** Rebuilds the bar only when its state changes, so a code being typed is left alone. */
  function draw() {
    const now = Date.now(), state = lockState(lock, now);
    if (state !== "locked") code = "";
    const key = [state, lock?.mode, lock?.minutes, code].join();
    if (key !== drawn) {
      drawn = key;
      root.hidden = state === "off";
      if (code) codeForm();
      else if (state === "locked") {
        root.replaceChildren(el("span", "lock-text", t("lockLocked")), lock.mode === "code"
          ? button(t("lockWithCode"), () => { code = randomCode(); draw(); })
          : button(t("lockWait", lock.minutes), () => save(askToOpen(lock))));
      } else {
        root.replaceChildren(el("span", "lock-text"), button(state === "open" ? t("lockNow") : t("cancel"), () => save(closeLock(lock))));
      }
      onChange(lock);
    }
    const text = root.querySelector(".lock-text");
    if (state === "waiting") text.textContent = t("lockOpensIn", clock(lock.openFrom - now));
    if (state === "open") text.textContent = t("lockOpenFor", clock(lock.openFrom + OPEN_MS - now));
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.lock) return;
    lock = changes.lock.newValue;
    draw();
  });
  ({ lock } = await chrome.storage.local.get("lock"));
  draw();
  setInterval(draw, 500);
}
