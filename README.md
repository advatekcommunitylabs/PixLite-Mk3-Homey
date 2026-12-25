# Advatek PixLite® Mk3 for Homey Pro

![Control pixel LEDs with Homey Pro and Advatek PixLite Mk3](docs/pixlite.png)

Start a garden light show at sunset, dim it later and let it fade out at midnight. Homey Pro sets the timing. Your PixLite plays the scene locally, so your computer can stay off.

> **Developer preview.** [Run the preview](#run-the-preview) on Homey Pro using the Homey CLI. The app isn’t available in the Homey App Store.

## What you need

- **Homey Pro** running Homey 12.9.0 or later, on the same network as your controller.
- **[PixLite® Mk3](https://www.advateklighting.com/pixlite-product-comparison)** with firmware 4.0.0 or later and API v1.10. Designed for all five models. We’ve tested development builds on the A4-S and E16-S. The E4-S, T8-S and T16X-S still need hardware testing.
- **An industrial microSD card** for saved scenes and playlists. You can pair, dim and set a solid colour without a card.

## Play your first scene

1. **Configure your lights.** Find the controller with [Advatek Assistant 3](https://www.advateklighting.com/downloads/software). Double-click it, set the pixel type and count under **Pixel Outputs**, then save and test your lights.
2. **Create or record.** Insert the microSD card. Create effects in Advatek’s free [SHOWTime™ Studio](https://www.advateklighting.com/tools/showtime-studio) or record your lighting software’s output using [SHOWTime™](https://www.advateklighting.com/software/showtime) on PixLite. Save the scenes to the card.
3. **Connect.** With the preview running, add **Advatek → PixLite® Mk3** in Homey. Match the MAC address to the label. Choose **Operator** for everyday lighting or **Administrator** for maintenance. Passwords are optional and require HTTPS.
4. **Play.** Choose a scene or playlist from the light in Homey. Scenes appear first. Playback starts when you stop scrolling.

To change the tile after pairing, open the device in Homey and choose **Settings → Icon**. Repair leaves your icon choice alone.

## Control a room from your dashboard

<img src="widgets/lighting/preview-dark.png" width="250" alt="PixLite player preview with a power button and brightness slider">

Add **PixLite® player** to a Homey dashboard and select a controller. Open **Scenes and playlists** and tap a name to play it. The list closes once playback is confirmed. While a playlist runs, the player shows the current scene and the playlist it belongs to. Tap a shortened title to read it in full. Expand **Live readings** for measurements available on your model.

## Automate an evening

![Sunset, play Garden at 70%. At 9:30 pm, dim to 35%. At midnight, turn the lights off.](docs/flow.png)

Create three Homey Flows using **Play a scene at brightness**, **Dim** and **Turn off**. Replace *Garden* with your scene name, or use **Play a playlist at brightness** for a sequence.

**Two rooms at once?** Each PixLite plays one scene or playlist at a time. Add a second PixLite to the same Homey Pro to start a cinema scene while the garden playlist keeps running.

<details>
<summary>Brightness, colour and fades</summary>

- Recall keeps the current brightness or restores the last level when off. If there’s no saved level, **Default brightness** starts at 100%.
- A live blackout takes priority unless you enable **Override live blackout on recall** or specify a brightness in a Flow.
- Dimming keeps playback running. Choosing a solid colour replaces the show. Only DMX ports configured as outputs have separate brightness sliders.
- RGBW and RGBWX lights have a white brightness control. For warm and cool whites on RGBWX, match W and X to your strip in the Advatek app settings to enable colour temperature.
- In **Advanced settings**, switch-off defaults to 2 seconds. Solid colours fade directly over 1 second. Scene and playlist changes fade through black over 1 second, including Next and Previous. Set a fade to zero for an instant change.

</details>

<details>
<summary>Monitoring and fault alerts</summary>

Check what’s playing, controller status, temperature and frame counters where available. Timestamps show when a value changed. Use **Overrun count increased** or **Dropped frame count increased** in a Flow to catch new problems.

The **A4-S** also reports voltage, current and fuse status. Its total current excludes separately powered LEDs. For a fuse alert, start a Flow with **Pixel output power status changed**, check whether **New value** equals **Overcurrent trip**, then send a notification.

</details>

<details>
<summary>Live input and maintenance</summary>

Use **Return to Live Data**, **Freeze outputs** or **Blank outputs** from Maintenance or a Flow. After blanking, select a source to resume. To let the live source set brightness too, use **Return pixel brightness to live input**.

Use **Repair** to switch to **Administrator** for Identify and the indicator LEDs. Use **Advanced Settings → Enable indicator LEDs** to save the status and Ethernet LED setting on PixLite. Resolve any unsaved changes in PixLite first.

**E16-S preview note.** Save indicator changes while idle. During playlist tests we observed overruns and a dropped frame around saves.

</details>

## Run the preview

The [app manifest](.homeycompose/app.json) lists the current preview version. Insights charts include brightness, frame rates and new faults per minute. On the A4-S, estimated LED power covers only LEDs powered by the controller.

<details>
<summary>Developer setup and tests</summary>

Tested with [Node.js 24](https://nodejs.org/) and [Homey CLI](https://apps.developer.homey.app/the-basics/getting-started/homey-cli) 4.6.4. From the repository root, run

```sh
npm ci
npm run setup
npm run check
npm test
homey app validate --level verified
```

Sign in, select your test Homey Pro and run the app directly on it for local discovery.

```sh
homey login
homey select
homey app run --remote
```

If discovery misses your controller, enter its IPv4 and MAC addresses manually. For a first test, recall a known scene and check its name and brightness.

</details>

<details>
<summary>Contributing</summary>

Start a branch from current `main`. Keep changes small and add a regression test in [test](test) for each fix.

- **Scene playback** follows the [Flow cards](drivers/pixlite/driver.flow.compose.json) through the [device handler](drivers/pixlite/device.ts) to the [PixLite client](lib/pixlite.ts). The [scene wheel](lib/scene-wheel.ts) handles scrolling.
- **Monitoring** lives in [readings](lib/readings.ts). Check both supported and missing readings.
- **Pairing** and Repair share [one form](drivers/pixlite/pair/connect.html). Edit the source and [Homey Compose files](.homeycompose), leaving generated `app.json` and `.homeybuild` out of Git.
- **Device icons** use the model detected during pairing. The five official Homey model icons are under `drivers/pixlite/assets/`; models without artwork use the LED strip. Existing tiles and their icon choices are unchanged.

Run the checks above and `homey app build` before opening a PR. Use fictional device details in tests. Keep bench scripts and controller backups outside the checkout.

</details>

[Report an issue](https://github.com/advatekcommunitylabs/PixLite-Mk3-Homey/issues) with your controller model, firmware and Homey version. Leave out passwords, network addresses and device identifiers.

## Localisation

The app uses Homey SDK translation objects for manifest, capability and Flow metadata and `locales/en.json` for custom views and runtime presentation. Other supported file names are `nl.json`, `de.json`, `fr.json`, `it.json`, `sv.json`, `no.json`, `es.json`, `da.json`, `ru.json`, `pl.json`, `ko.json` and `ar.json`. Add reviewed translations with the same keys and `__token__` placeholders; missing translations fall back to English. Do not translate identifiers, stored Flow argument values, firmware protocol keys, or names created by users. Test longer strings and Arabic right-to-left layouts in real Homey views before publishing each translation. No placeholder translated files are shipped. Run `npm test` for catalogue coverage, interpolation and compatibility. With Playwright WebKit available, run `node scripts/verify-localization.cjs` (set `PLAYWRIGHT_MODULE` if needed) to smoke-test Pair/Repair, Settings and Widget using an English and pseudo-RTL Homey SDK fixture. Run `node scripts/verify-rtl.cjs` for styled mobile layout, discovery animation, slider direction and pointer/keyboard checks in both themes; set `SHARP_MODULE` to enable rendered pixel sampling.

## Licence and trademarks

The app code is licensed under [Apache 2.0](LICENSE). Artwork, icons, product renders and trademarks are excluded from that grant. The five model icons are unchanged [Homey vectors](https://github.com/athombv/homey-vectors-public/commit/ac08fb732a13d9bd7476b7d4c21397d919e7bfed) from Athom B.V., distributed separately under [GPL-3.0](drivers/pixlite/assets/LICENSE.homey-vectors). The sensor icons are [Material Design Icons by Pictogrammers](https://github.com/Templarian/MaterialDesign), distributed under Apache 2.0.

PixLite and the Advatek marks belong to [Advatek Lighting](https://www.advateklighting.com/). Homey and the Homey logo belong to Athom B.V. Their use identifies the intended platform and does not imply endorsement or certification.
