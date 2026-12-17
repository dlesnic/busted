# Security policy

## Supported versions

Fixes go into the newest version, on the [Chrome Web Store](https://chromewebstore.google.com/detail/hboldmfdfgijnjjndagdnalehfjngphg) and in this repository. Please check that the problem is still there in that version.

## Report a vulnerability

Please don't open a public issue. Write to **hello@gotbusted.app** with:

- what the problem is and what someone could do with it
- the steps to reproduce it
- your Busted version (shown on `chrome://extensions`), browser and system

You will get an answer from the person who writes the code. Once a fix is out, it is listed in the [changelog](CHANGELOG.md), with your name if you want it there.

## What counts

Busted promises that it can't read your pages and sends no data. Anything that breaks one of these is a security problem:

- a way for a web page to read or change your list, settings or Insights data
- any data leaving the browser, other than the version number in the address of the page that opens when you remove Busted
- a backup file that can run code or damage the extension when it is loaded
- code injection in the popup, the blocked page, Insights or Settings

A way around a block is a normal bug, so [open an issue](https://github.com/dlesnic/busted/issues/new?template=bug.yml) for it. Removing Busted or using Chrome's developer tools always gets around it, and that is expected.
