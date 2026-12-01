# Changelog

Dates are the day each version was built.

## 1.4.2 (2026-12-01)

### New

- Settings now has "Review Busted" and "Send feedback" buttons. "Send feedback" opens our support page.

### Changed

- The review request in the popup now asks for an honest review, good or bad. It waits at least 3 days, and until you've had 5 blocked visits or finished a focus session. Everyone sees the same buttons, and once you choose one, it doesn't come back.
- To know when to ask, Busted saves a count of blocked visits that stops at 5, and whether you've finished a focus session. Both stay in your browser and don't say which sites were blocked. Backups don't include them.
- In the 10 languages other than English, Busted's name now starts with what it does and ends with "Busted".

## 1.4.1 (2026-11-29)

### Privacy fix

- If you had allowed Busted in incognito and turned on Insights, earlier versions with Insights also saved the names of sites you visited in incognito, when and how long you used them, and how often you opened them. This data stayed in your browser and was never sent to us. From this version on, Insights never saves anything from incognito windows. Busted can't tell which older records came from incognito. To delete all Insights data, open Busted > Settings > Delete all data. Otherwise, each day's data is deleted after 90 days.

### Changed

- Insights is now on for new installs. If you update, your choice stays the same. The only place to turn it off is Settings.
- While Insights is on, Busted now also saves how many times you try to open blocked sites each day, for up to 90 days and only in your browser.
- The first wheel spin each day for each entry on your list now always wins. Later spins still win 25% of the time.

### New

- A clearer blocked page that says why a site is blocked, with charts of your time, tries and busiest hours.
- A lock for your list: wait, or type a random code, before you can pause, change or remove a block.
- Back up your list and settings to a file, and load them again.
- Up to 6 time windows per site, and daily limits that work only during set hours.
- Busted in more languages.

### Lighter

- The download is about 40% smaller, even with the new languages.
- When only Insights needs it, Busted checks every 5 minutes instead of every minute. It doesn't check for Insights when you're away or using another app.
- The wheel's video loads only when it's about to play.

## 1.4.0 (2026-11-25)

- Insights: a page that shows where your browsing time goes. Time per site, work against distractions, day by day, and the hours when you drift. It is off until you turn it on.
- What stands out: your biggest distraction, your drift hours and sites you open out of habit.
- New store summary: "Website blocker and screen time tracker...".
- Hoot reacts to your day on the Insights page and in the popup, and the toolbar icon shows today's time on distracting sites, in green, purple, pink or red as it grows.
- You can mark any site as work, neutral or distraction, pause the recording, or delete everything.
- When each site was open: today's time ranges, and the usual hours over 7 or 30 days.
- Suggested blocks, each with a first choice and an alternative, and Block / Limit buttons on every site.
- Only site names and times are kept, only in your browser, for 90 days.
- Time is no longer counted for a page left open while you are away: after two minutes without keyboard or mouse the count stops, unless the tab is playing sound. A locked screen never counts. This applies to daily limits too, and needs one new permission, `idle`, which shows no warning.
- The files moved into folders (`popup/`, `blocked/`, `background/`, `lib/`, `dashboard/`).

## 1.3.1 (2026-11-18)

- New store title and summary: "Busted: Website Blocker & Focus Mode".
- A one-time "Rate Busted" request in the popup, three days after the first use. "No thanks" hides it for good.

## 1.3.0 (2026-11-13)

- Block one part of a site: `youtube.com/shorts` blocks Shorts and leaves the rest of YouTube open. There is a "YouTube Shorts" chip in Quick add.
- Focus sessions: 25, 50 or your own number of minutes. Block your list, or block everything except a short allowed list. No pause, and ending early takes a 60 second wait. Blocked tabs go back to where they were when the session ends.
- Daily limit per site: open until the minutes run out, then blocked until midnight.
- Removing the extension opens a short "why did you uninstall" page.
- No new permissions.

## 1.2.1 (2026-11-12)

Bug fixes:

- A pass won on the wheel was lost when the cutscene failed to play.
- The popup ignored a running pass.
- Schedules could switch on or off up to a minute late.
- A pass covered one domain only. It now covers every domain of the same site (x.com and twitter.com, all Amazon stores).
- A fix for the close button of the wheel.

## 1.2.0 (2026-11-09)

- The Wheel of Freedom: a spin that sometimes gives a 5 minute pass.
- New 3D art for Hoot the owl, and Lucky the fox in the jackpot cutscene.

## 1.1.1 (2026-11-08)

- Renamed from Focus Blocker to Busted. Hoot the owl moves into the blocked page.

## 1.0.0 to 1.0.2 (2026-11-06)

- First versions, under the name Focus Blocker: a block list, weekly schedules, one-click presets, and a blocked page whose Unblock button runs away from the cursor.
