# Changelog

Dates are the day each version was built.

## 1.5.4 (2026-12-23)

### Changed
- The Spanish, Portuguese, German and Russian store names now start with screen time and also name site blocking and the time limit.

## 1.5.3 (2026-12-14)

### Changed
- Screen readers: buttons that stay chosen (Always, Schedule, 25 min, days, quick-add sites, 7 days) say whether they are chosen.
- Screen readers: each site's buttons name the site, such as "Remove: youtube.com", and the schedule button says whether its editor is open.
- Screen readers: daily limit buttons say "min a day", and the Focus button says whether its panel is open.
- With the wheel open, the Tab key stays inside it.
- Selected buttons and the "+ Add hours" link have more contrast.

## 1.5.2 (2026-12-13)

### Changed
- The English store name is now "Site Blocker: Daily Time Limits & Block YouTube Shorts - Busted", and the short description names each way to block.
- A schedule no longer wakes Busted every minute. It wakes up once, when the schedule starts or ends. Daily limits, focus sessions and passes still check every minute.
- The Insights page takes only what changed instead of reading all its data again, and redraws only while it can be seen.
- The popup no longer redraws its list when only daily-limit time changed and no site has a limit.
- The wheel on the blocked page is drawn without innerHTML.

### Fixed
- A backup could not be loaded back if it held a name the list can't take, such as "localhost", added from Insights. Such names get no Block or Limit button in Insights, and backups leave them out.

### Removed
- Two unused image files.

## 1.5.1 (2026-12-08)

### Changed
- The English store name is now "Site Blocker: Block Websites & Focus Mode - Busted", the words people search for. Other languages keep their names.

## 1.5.0 (2026-12-07)

### Added

- **Groups.** One rule for several sites. "+ Add group" opens a screen of its own: give the group a name, pick its days and hours (or leave it on always), and add its sites. Nothing is saved until "Create group", and Cancel leaves everything as it was.
- Groups sit above Quick add. Each shows its name, whether it is blocking now, its hours and its sites, with one switch to pause them all.
- Click a group to open it. Its hours and its sites are changed there: add a site, take one out, or delete the group. A site that is taken out keeps the group's hours as its own, and deleting a group removes its sites too.
- Groups are part of the backup file.

### Changed

- The site in the tab behind the popup waits in the box as a tag with its logo. Block, or Enter, adds it. Typing something else puts the tag away. This takes the place of the "Block current site" button.
- A site that has a Quick add chip is blocked the way its chip blocks it: from x.com, both x.com and twitter.com are added.
- The popup with no sites no longer shows the lotus picture.
- The blocked page sits in one framed card. A chart with nothing saved yet shows faint outlines and a line of text, not an empty grid.
- The numbers table on the blocked page has a thin scrollbar in the page's colours.

### Fixed

- If a schedule or a daily limit ended in the same moment the blocked page opened, the page stayed up until it was reloaded. It now goes back to the site.

### Notes

- A group is on always or has hours. Daily limits stay per site.
- With the lock on, a group that has sites can't be paused, changed or deleted, and its sites can't be taken out. New sites can still be added to it, and a new group can still be made.

## 1.4.3 (2026-12-03)

### Fixed

- A site written with a dot after its name, like `tiktok.com.`, got past its block. It is now blocked like the normal address.
- Typing a time in the schedule editor saved after the first digit and lost the rest. Times can be typed again. The row's status (Blocked or Off-hours) follows the new time at once.
- A page could send a tab to an odd address (`http://constructor/`) that made Insights fail and stopped new blocks from taking effect until the browser was restarted.
- With a few seconds left on a daily limit and nobody at the computer, Busted kept waking up every few seconds. It now waits until you are back.
- A "Spin again" you won on the wheel was lost if you closed the wheel and opened it again.
- "Delete all data" in Settings left today's count of tries behind. It now removes it too.
- On the Insights page, "+2 more" after today's times was in English in every language.
- When a schedule ended or a daily limit reset while the blocked page was open, the page stayed and said "This site is blocked". The tab now goes back to the site, as it does after a focus session.
- A site with several addresses, like Amazon's stores, gave one guaranteed wheel win a day for each address. It is now one guaranteed win and one 20 minute wait for the site as a whole.
- Domains in their own alphabet, like `müller.de` or `яндекс.рф`, were refused. They can be added now, and are shown in the form browsers use (`xn--mller-kva.de`).
- The 90 day cleanup ran only while Insights was on. It now runs once a day either way, and also clears old wheel spin times.
- The wheel can be used from the keyboard: it takes the focus when it opens, Escape closes it, and a screen reader hears the result. The popup's switches and its clock and remove buttons have names, and show where the keyboard is.

- A blocked site still loaded when it was embedded in a frame on another page, such as a video player inside an article. It is blocked there too now.
- Other spellings of a blocked part of a site, like `/%73horts` or `//shorts`, got past the block.
- The popup and the Insights page lost the keyboard's place every time they redrew. They keep it now.
- A popup that was already open didn't notice a site added from the Insights page or from a backup, and could remove it again with the next click.
- The Insights page needed sideways scrolling in narrow windows.
- After 48 separate visits to a site in one day, a later visit could make it look as if you had been there for hours.
- On the blocked page, the busiest hours of a site were wrong when they ran past midnight.
- In Hebrew, a long address in the popup was cut at the site name and not at its end.
- In Settings, the arrow of the Lock dropdown sat against the right edge. It has room now, also in right-to-left languages.
- "Review Busted" led to a page that doesn't exist when Busted was loaded from its folder and not from the store. It always opens Busted's store page now.

### Changed

- With "reduce motion" turned on in your system, the wheel makes a short turn and its lights hold still.
- Busted rewrites its block rules only when they change, not at every check.
- The focus panel says what each row chooses ("How long", "What to block"), and the chosen option is outlined so that only Start looks like a button.
- Insights cards no longer have a coloured bar down one side.
- The popup's scroll bar is thin and dark.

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
