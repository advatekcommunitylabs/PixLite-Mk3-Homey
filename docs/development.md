# Development

This app targets Homey Pro on the local network. The current version is defined by `.homeycompose/app.json`; generated `app.json` and `.homeybuild/` are not source files.

## Setup and checks

Use [Node.js 24](https://nodejs.org/) and [Homey CLI](https://apps.developer.homey.app/the-basics/getting-started/homey-cli) (tested with 4.6.4).

```sh
npm ci
npm run setup
npm run check
npm test
npm run build
homey app validate --level verified
homey app build
homey app validate --level publish
```

Use a spare controller and the firmware approved for it. To install a persistent development build on a selected test Homey Pro:

```sh
homey login
homey select
homey app install
```

Confirm the selected Homey before installation. Do not use `--clean` or uninstall/re-pair an existing device to test an update. `homey app run --remote` is useful for a temporary debugging session; stopping a run can remove its temporary app. Keep a known-good rollback package outside the source checkout.

For a first physical test, pair a spare, check its default model icon, then recall a known scene at a safe brightness and confirm playback on the controller.

## Source layout

- `.homeycompose/` and `drivers/pixlite/driver.*.compose.json`: app manifest, capabilities, settings and Flow cards; let Homey Compose generate the combined manifest.
- `drivers/pixlite/`: pairing and Repair share one form; device logic and dynamic capability handling live in the driver.
- `lib/`: PixLite transport, discovery, playback, readings, and localisation. The public Advatek device root CA is required for controller identity verification.
- `locales/`: custom view and runtime messages.
- `widgets/lighting/`: dashboard widget and scoped API.
- `settings/`: advanced RGBWX channel mapping.
- `test/` and `scripts/`: automated regression and build/visual checks.

The official per-model SVGs under `drivers/pixlite/assets/` are kept byte-for-byte as supplied by Athom. Unknown models use the LED strip fallback. Device IDs, Flow IDs and filenames must stay stable. Repair must not overwrite the user's icon choice.

## Localisation

Homey SDK language maps cover static manifest, capability and Flow metadata. `locales/en.json` contains custom-view/runtime text and provides English fallback. Add reviewed translations for `nl`, `de`, `fr`, `it`, `sv`, `no`, `es`, `da`, `ru`, `pl`, `ko` or `ar` as needed. Keep keys and `__token__` placeholders consistent. Translate the Store README and all app-facing labels together before declaring a language supported.

Do not translate controller protocol keys, stored Flow argument values, identifiers or user-created names. Test longer text and Arabic right-to-left rendering in actual Homey views before publication. English is the only complete production locale currently included.

`npm test` checks the locale catalogue as well as core app behaviour. For a styled mobile-WebKit smoke test, install Playwright/WebKit in your local QA tools and run:

```sh
node scripts/verify-localization.cjs
node scripts/verify-rtl.cjs
```

Set `PLAYWRIGHT_MODULE` if the local module is not in the default resolution path; optional `SHARP_MODULE` enables rendered slider pixel sampling. These tests use a simulated Homey SDK, not live device control. Native mobile verification remains separate.

## Contributing

Branch from current `main`, keep changes focused, add a regression test and run the checks above before opening a PR. Use fictional controller details in tests; do not commit credentials, device backups, captures or local submission archives. Review third-party licences before adding dependencies or artwork. See [SECURITY.md](../SECURITY.md) for responsible disclosure.
