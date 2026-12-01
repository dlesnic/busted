// When to ask for a review: once, after 3 days, and only if Busted has helped.
// Two small values are saved for this, only in this browser: a count of blocked visits that stops at 5,
// and whether a focus session ran to its end. Neither says which sites were blocked.
import { focusEnd } from "./shared.js";

const AFTER_MS = 3 * 24 * 3600 * 1000;
const ENOUGH_BLOCKS = 5;

/** rate = { since: first popup open, answer?: "yes" | "no" } */
export const readyToAsk = (rate, { helpedBlocks = 0, helpedFocus = false }, now = Date.now()) =>
  !rate.answer && now - rate.since >= AFTER_MS && (helpedFocus || helpedBlocks >= ENOUGH_BLOCKS);

export const countBlock = (n) => Math.min((Number(n) || 0) + 1, ENOUGH_BLOCKS);

/** A session that was ended early doesn't count. */
export const ranToEnd = (focus) => focusEnd(focus) === focus.until;

export const reviewUrl = () => `https://chromewebstore.google.com/detail/${chrome.runtime.id}/reviews`;
