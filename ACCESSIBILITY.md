# Accessibility

Busted should be usable by everyone who wants to block a site, including people who use only a keyboard, a screen reader, or reduced motion. This page says what is in place, how it was tested, and how to report a barrier.

## What is in place

- **Keyboard.** Every button, switch and field can be reached with Tab and used with Enter or Space, with a visible outline on the one in focus. The wheel on the blocked page keeps the focus inside it, and Escape closes it.
- **Screen readers.** Every control has a name, and a site's buttons name the site, such as "Remove: youtube.com". Chosen buttons say they are chosen, buttons that open a panel say whether it is open, and the wheel's result is announced.
- **Contrast.** Selected buttons and links got stronger colors in version 1.5.3.
- **Charts.** The charts on the blocked page have a "Show numbers" button that turns them into plain numbers.
- **Motion.** With reduce motion turned on in your system, Busted stops its animations, including the wheel's spin.
- **Languages.** Busted comes in 11 languages. Each page tells the browser which one it is in, and Hebrew runs right to left.

We work toward [WCAG 2.2 Level AA](https://www.w3.org/TR/WCAG22/). It is the goal that guides the work, not a certificate.

## How it was tested

- **By ear with VoiceOver** on macOS, in Chromium, on 14 December 2026: the popup, the blocked page and the wheel. What sounded wrong was fixed and listened to again, and the fixes are in version 1.5.3.
- **On every test run**, the end-to-end tests check control names, chosen and open states, the focus inside the wheel, and reduced motion.

Busted works in Chrome and Firefox on a computer. If you use another screen reader, such as NVDA, JAWS or Orca, we would love to hear how it goes.

## Report a barrier

[Open an issue](https://github.com/dlesnic/busted/issues/new?template=bug.yml) or write to hello@gotbusted.app if you would rather not post in public. It helps to know:

- what you were trying to do, and what happened instead
- your browser, system and assistive technology, with versions if you know them

You don't need to share a diagnosis or anything else about yourself. A barrier that stops you from blocking a site, or from getting out of a screen, comes first.

## If you change the interface

- Go through your change with only the keyboard. Nothing should be skipped, and the focus should never get lost or stuck.
- Give every control a name, and don't use color as the only sign of a state.
- Respect `prefers-reduced-motion`.
- Add a test for names and states in `tests/e2e.mjs`.
