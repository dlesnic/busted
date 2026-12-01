// The optional lock: existing blocks can't be weakened on impulse. Pure functions, nothing to remember.
//
// lock = { mode: "wait", minutes: 1 | 5 | 15 } or { mode: "code" }, plus openFrom (a timestamp) once it was asked to
// open. From then on changes are allowed for 5 minutes, and then it locks again by itself.
// Adding a site or resuming a paused one never needs it.

export const OPEN_MS = 5 * 60000;
const waitMs = (lock) => (lock.mode === "wait" ? lock.minutes * 60000 : 0);

/** "off", "locked", "waiting" (it will open by itself) or "open" */
export function lockState(lock, now = Date.now()) {
  if (!lock?.mode) return "off";
  const from = lock.openFrom;
  // Further away than the wait itself means the clock was moved back: ask again.
  if (!from || from - now > waitMs(lock) || now >= from + OPEN_MS) return "locked";
  return now < from ? "waiting" : "open";
}

/** Are changes that weaken a block not allowed right now? */
export const changesLocked = (lock, now = Date.now()) => ["locked", "waiting"].includes(lockState(lock, now));

/** Start the wait. Does nothing for a code lock, or if it is already waiting or open. */
export const askToOpen = (lock, now = Date.now()) =>
  lock.mode === "wait" && lockState(lock, now) === "locked" ? { ...lock, openFrom: now + waitMs(lock) } : lock;

const plain = (code) => String(code).replace(/[^a-z0-9]/gi, "").toUpperCase();
/** Open a code lock, or null if the typed code is wrong. Spaces, dashes and small letters don't matter. */
export const openWithCode = (lock, code, typed, now = Date.now()) =>
  lock.mode === "code" && plain(code) && plain(code) === plain(typed) ? { ...lock, openFrom: now } : null;

/** Lock again now, or call off the wait. */
export function closeLock(lock) {
  const { openFrom, ...rest } = lock;
  return rest;
}

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0 or 1, which look alike
/** A new code to copy by hand: 24 characters in groups of four. */
export function randomCode() {
  const chars = [...crypto.getRandomValues(new Uint32Array(24))].map((n) => LETTERS[n % LETTERS.length]);
  return chars.join("").match(/.{4}/g).join("-");
}
