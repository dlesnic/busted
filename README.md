<p align="center">
  <img src="docs/private.png" width="800" alt="Private by design: the blocker that can't read your pages. It can't read or change what's on them. No account, no ads. Open source. Next to it, the popup: a group called Work hours, blocked on weekdays from 09:00 to 18:00, with reddit.com, linkedin.com and news.ycombinator.com, above Quick add and the sites tiktok.com, youtube.com and instagram.com.">
</p>

<p align="center">
  <img src="docs/dashboard.png" width="800" alt="The Insights page for 7 days: 35h 4m on sites, 24h 41m of work and 10h 23m of distractions, a day by day chart, and the hours when distractions happen.">
</p>

<p align="center">
  <img src="docs/dashboard-sites.png" width="800" alt="Suggested blocks for youtube.com, reddit.com and x.com, each with a Block button and a daily limit button, above the list of sites with the time on each one and its own Block and Limit buttons.">
</p>

<p align="center">
  <a href="https://gotbusted.app"><img src="docs/banner.png" width="720" alt="Busted, the website blocker that judges you. Hoot the owl stands between a raccoon and a fox."></a>
</p>

<p align="center">
  A website blocker and time tracker for Chrome and Firefox, small enough to read before you trust it.<br>
  Block sites always, on a schedule, or after a daily limit.<br>
  See the time you spend on each website, saved only on your computer.<br>
  Open a blocked site anyway and an owl catches you.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg"><img src="https://img.shields.io/badge/Add%20to%20Chrome-free-7c5cff?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Add to Chrome, free"></a>
  <a href="https://addons.mozilla.org/firefox/addon/busted-website-blocker/"><img src="https://img.shields.io/badge/Add%20to%20Firefox-free-7c5cff?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Add to Firefox, free"></a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg"><img src="https://img.shields.io/chrome-web-store/v/hboldmfdfgijnjjndagdnalehfjngphg?label=chrome%20web%20store&color=7c5cff" alt="Version on the Chrome Web Store"></a>
  <img src="https://img.shields.io/badge/manifest-v3-7c5cff" alt="Manifest V3">
  <img src="https://img.shields.io/badge/data%20collected-none-2ea44f" alt="No data collected">
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-ff5c8a" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#why-another-blocker">Why</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#the-wheel-of-freedom">The wheel</a> ·
  <a href="#install">Install</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="https://gotbusted.app">gotbusted.app</a> ·
  <a href="https://www.youtube.com/watch?v=rmgBHqof8_Y">Video</a>
</p>

<p align="center">
  <img src="docs/blocked.png" width="800" alt="The page you get when youtube.com reaches its daily limit: the reason, a Back to work button, a 5 minute pass button, a chart of the time spent there in the last 7 days, and Hoot the owl saying: You typed that faster than anything useful today.">
</p>

<p align="center"><i>Go on, try for a 5 minute pass.</i></p>

## Why another blocker

A website blocker sees the address of every tab you open. The Chrome Web Store has plenty of them, and I had no way to tell what most of them do with that. So I wanted one small enough to check in one sitting.

- **Plain JavaScript you can read.** No build step, no libraries, nothing minified.
- **No host permissions.** Busted sees the address of a tab. It cannot read or change what is on the page.
- **No network requests.** This prints nothing:
  ```sh
  grep -rnE "fetch\(|XMLHttpRequest|WebSocket|sendBeacon" extension/
  ```
- **No account, no analytics.** Your list, schedules and counters stay in `chrome.storage.local` on your device. So does everything Insights saves.
- **The store version is built from this code.** `tools/package.sh` zips the `extension/` folder as it is, and that zip is what I upload. Each version from 1.3.1 on has a [tag](https://github.com/dlesnic/busted/tags) with its exact source. Use the one that matches the version number in the store.

Three things open a web page in your browser, and only when you do them. Removing the extension opens a short "why did you leave" page on gotbusted.app, with the version number in the address and nothing else. The "Review Busted" button opens Busted's reviews in the Chrome Web Store. The "Send feedback" button in Settings opens gotbusted.app/support/.

## What it does

<table>
  <tr>
    <td width="36%" valign="top">
      <img src="docs/popup.gif" alt="The popup in use: a group called Work hours is made for weekdays from 09:00 to 18:00 with reddit.com, youtube.com/shorts and news.ycombinator.com in it, then Instagram is blocked from Quick add and the group is paused and turned back on">
    </td>
    <td valign="top">

**A whole site, or one part of it.** `youtube.com/shorts` blocks Shorts and leaves the rest of YouTube alone. `reddit.com/r/all` works the same way.

**47 sites in Quick add.** From TikTok and Instagram to Hacker News and Steam. Subdomains are covered, so `youtube.com` also blocks `m.youtube.com`.

**Schedules.** Pick the days and the hours. A window that ends before it starts runs overnight, like 23:00 to 07:00.

**Daily limits.** 15, 30, 60 or your own number of minutes a day. Only time with the site in the tab in front of you counts, and only while you are at the computer. When the minutes run out, the site is blocked until midnight.

**Focus sessions.** 25, 50 or up to 180 minutes. Block your list, or block everything except the few sites you need. There is no pause, and ending early takes a 60 second wait. When the session ends, blocked tabs go back to the page they were on.

**Insights.** See your time per site, work against distractions, day by day, and the hours when you drift. Busted also suggests blocks, and the blocked page shows your time, tries and busiest hours. Insights is on for new installs. It keeps site names, when, how long and how often you use them, and your tries to open blocked sites, only in your browser and for 90 days. It never saves anything from incognito windows. You can turn it off or delete the data in Settings.

**Groups.** One rule for several sites. Make a group such as "Work hours", give it hours, and add sites to it. A change to the group's hours changes all its sites, and one switch pauses them together.

<p align="center">
  <img src="docs/groups.png" width="800" alt="Two views of the popup. On the left, a group called Work hours, blocked on weekdays from 09:00 to 18:00, with three sites and one switch, above Quick add and the list of sites. On the right, the group's own screen: its days and hours, and its sites reddit.com, youtube.com/shorts and news.ycombinator.com.">
</p>

**Several time windows.** Up to 6 per site, on the same days. For example, 09:00 to 12:00 and 13:00 to 18:00.

**Daily limits during set hours.** For example, 30 minutes of YouTube while you work. Outside those hours, the site is open and no time is counted.

**A lock for your list.** To pause, change or remove a block, wait 1, 5 or 15 minutes, or type a random 24-character code. Then you have 5 minutes to make changes. You can always add sites or resume paused ones. It's there to stop impulses, so it can't stop someone from removing Busted or using Chrome's developer tools.

**Backup.** Save your list and settings to a file and load them on another computer. Your activity and the lock are never included.

**No way around it through an open tab.** Tabs already on a site you just blocked are sent to the blocked page. The Back button and cached pages are covered too. A blocked site is also stopped when it is embedded in a frame on another page.

  </td>
  </tr>
</table>

## The Wheel of Freedom

Chrome's own error page would do the job. Busted shows Hoot, who counts how many times you tried today and has an opinion about it. And once every 20 minutes, per site, you get to spin.

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/wheel.gif" alt="The wheel spins and stops on the slice called Nothing. Hoot pops up over the wheel."></td>
    <td width="50%" align="center"><img src="docs/jackpot.gif" alt="The wheel stops on the 5 minute pass. Lucky the fox throws a net over Hoot."></td>
  </tr>
  <tr>
    <td align="center">Most slices send you back to work, or to do 10 push-ups.</td>
    <td align="center">One thin slice is a real 5 minute pass. Lucky the fox takes care of Hoot.</td>
  </tr>
</table>

The pass slice is drawn smaller than your real chance of hitting it. Your first spin each day for each entry on your list always wins. Later spins win 25% of the time. You can check it in [`blocked.js`](extension/blocked/blocked.js).

## Install

**From the store:** [Busted on the Chrome Web Store](https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg). Free, no account.

**From this code:**

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click "Load unpacked" and pick the `extension` folder.

Tested in Chrome and Chromium. I have not tried Edge, Brave or other Chromium browsers.

## How it works

```
extension/
  manifest.json
  background/service-worker.js   turns the list into block rules, checks schedules,
                                 counts daily-limit time, sends blocked tabs to the blocked page
  popup/                         the popup: the list, the schedule and limit editor, focus sessions
  blocked/                       the blocked page, its charts and the wheel
  settings/                      Insights on or off, the lock and backups
  dashboard/                     the Insights page
  lib/shared.js                  the rules: is this address blocked right now
  lib/presets.js                 the Quick add sites
  lib/categories.js              which sites count as work and which as distraction
  lib/insights.js                the Insights sums and advice
  lib/lock.js  lib/lock-ui.js    the lock
  lib/backup.js                  reads and writes backup files
  lib/i18n.js                    text in the user's language
  lib/rate.js                    when to ask for a review
  lib/browser.js                 the few things Chrome and Firefox do differently
  lib/focus.js                   keeps the keyboard's place when a list is redrawn
  _locales/                      the text, in 11 languages
  icons/  art/                   icons and mascot art
tests/unit.mjs                   tests for the sums, rules, lock, backups and languages
tests/e2e.mjs                    end-to-end tests
tools/package.sh                 builds the store zip
```

1. The popup saves your list to `chrome.storage.local`.
2. The service worker rebuilds the block rules from it: one `declarativeNetRequest` rule per entry that is active right now. Chrome itself stops the request before the site loads.
3. A tab listener then replaces Chrome's error page with the blocked page. It also catches what never reaches the network, like the Back button and navigation inside a page that is already open.
4. An alarm fires about every minute while a schedule, daily limit, focus session or pass needs it, and about every 5 minutes when only Insights does. Separate alarms fire at the moment a pass, a focus session or a daily limit ends.

### Permissions

| Permission | Why |
|---|---|
| `declarativeNetRequest` | Blocks requests for the sites on your list |
| `tabs` | Reads the address of open tabs, to send a tab on a blocked site to the blocked page and to count time for daily limits. Nothing is sent anywhere. With Insights turned on, the site name (like `youtube.com`) and the time on it are saved on your device; full addresses never are |
| `storage` | Saves your list and settings on your device |
| `alarms` | Wakes the extension for schedules, passes, limits and focus sessions |
| `favicon` | Shows site icons from Chrome's own local icon cache |
| `idle` | Tells whether anyone is at the computer, so time is not counted for a page left open while you are away |

## Tests

107 end-to-end tests drive the real extension in Chromium: the popup, the blocked page, the wheel, focus sessions, daily limits, the lock, backups, settings and Insights. 128 unit tests cover the rules, the Insights sums, the lock, backups and every translation.

```sh
npm install
npx playwright-core install chromium
npm test
```

`npm run build` makes the zip for the Chrome Web Store.

## Feedback

Found a bug, or a site that should be in Quick add? [Open an issue](https://github.com/dlesnic/busted/issues/new/choose). Pull requests are welcome as long as they add no permissions and no network requests.

If Busted helps you, a [review on the Chrome Web Store](https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg/reviews) does more for it than a star here. The list of changes is in [CHANGELOG.md](CHANGELOG.md).

## License

The code is MIT, see [LICENSE](LICENSE). The Busted name, the icon and the mascot art in `extension/art/` are not covered by it. The site icons in `extension/icons/sites/` belong to their owners.
