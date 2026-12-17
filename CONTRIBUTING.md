# Contributing

Bug reports, ideas, translation fixes and pull requests are welcome.

## Bugs and ideas

[Open an issue](https://github.com/dlesnic/busted/issues/new/choose). For a security problem, follow the [security policy](SECURITY.md) instead. For anything bigger than a small fix, open an issue before you write the code, so we can agree on it first.

## Rules for code

Busted is meant to be small enough to read before you trust it. A pull request has to keep it that way:

- No new permissions.
- No network requests. This must keep printing nothing:
  ```sh
  grep -rnE "fetch\(|XMLHttpRequest|WebSocket|sendBeacon" extension/
  ```
- Plain JavaScript in `extension/`: no libraries, no build step, nothing minified.
- Everything stays on the device. No analytics and no accounts.

## Run it

1. Clone the repository.
2. Open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and pick the `extension` folder.

## Test it

```sh
npm install
npx playwright-core install chromium
npm test
```

`npm run test:unit` runs only the quick tests. `npm run test:firefox` tests the Firefox package and needs Firefox installed.

Add a test for what you change. If you change the interface, go through the list in [ACCESSIBILITY.md](ACCESSIBILITY.md#if-you-change-the-interface).

## Text and translations

The text is in `extension/_locales/`, one folder per language. If you add or change a message, change it in every language, or say in the pull request which ones you could not do.

## Pull requests

Keep each one to a single change, and say what it does and how you checked it. By sending it you agree that your code is released under the [MIT license](LICENSE), and that you will follow the [code of conduct](CODE_OF_CONDUCT.md).
