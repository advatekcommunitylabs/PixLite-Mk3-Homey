# Advatek PixLite® Mk3 for Homey Pro

![Control pixel LEDs with Homey Pro and Advatek PixLite Mk3](docs/pixlite.png)

Start a garden light show at sunset, dim it later and let it fade out at midnight. Homey Pro sets the timing. Your PixLite plays the scene locally, so your computer can stay off.

> **Developer preview.** [Run the preview](#run-the-preview) on Homey Pro using the Homey CLI. The app isn’t available in the Homey App Store.

## What you need

- **Homey Pro** running Homey 12.9.0 or later, on the same network as your controller.
- **[PixLite® Mk3](https://www.advateklighting.com/pixlite-product-comparison)** with firmware 4.0.0 or later and API v1.10. Designed for all five models. We’ve tested development builds on the A4-S and E16-S. The E4-S, T8-S and T16X-S still need hardware testing.
- **An industrial microSD card** for saved scenes and playlists. You can pair, dim and set a solid colour without a card.

## Play your first scene

1. **Create or record.** Insert the card in your PixLite. Design an effect in Advatek’s free [SHOWTime™ Studio](https://www.advateklighting.com/tools/showtime-studio) and upload it to your PixLite. If you already use lighting software, record its output with [SHOWTime™](https://www.advateklighting.com/software/showtime) in the PixLite web interface. Save your scene to the card.
2. **Connect.** With the preview running, add **Advatek PixLite → PixLite Mk3** in Homey. Match the MAC address to the controller label. Choose **Operator** for lighting control. Only enter a password if you set one. Passwords require HTTPS.
3. **Play.** Open the light in Homey and select a name under **Scenes and playlists**. Scenes appear first. For a sequence, create a playlist in SHOWTime and select it from the same list.

## Automate an evening

![Sunset, play Garden at 70%. At 9:30 pm, dim to 35%. At midnight, turn the lights off.](docs/flow.png)

Create three Homey Flows using **Play a scene at brightness**, **Dim** and **Turn off**. Replace *Garden* with your scene name, or use **Play a playlist at brightness** for a sequence.

**Two rooms at once?** Each PixLite plays one scene or playlist at a time. Add a second PixLite to the same Homey Pro to start a cinema scene while the garden playlist keeps running.

<details>
<summary>Brightness, colour and fades</summary>

- Recall keeps the current brightness or restores the last level when off. If there’s no saved level, **Default brightness** starts at 100%.
- A live blackout takes priority unless you enable **Override live blackout on recall** or specify a brightness in a Flow.
- Dimming keeps playback running. Choosing a solid colour replaces the show. Only DMX ports configured as outputs have separate brightness sliders.
- In **Advanced settings**, switch-off defaults to 2 seconds. Solid colours fade directly over 1 second. Scene and playlist changes fade through black over 1 second, including Next and Previous. Set a fade to zero for an instant change.

</details>

<details>
<summary>Monitoring and fault alerts</summary>

Check what’s playing, controller status, temperature and frame counters where available. Timestamps show when a value changed. Use **Overrun count increased** or **Dropped frame count increased** in a Flow to catch new problems.

The **A4-S** also reports voltage, current and fuse status. Its total current excludes separately powered LEDs. For a fuse alert, start a Flow with **Pixel output power status changed**, check whether **New value** equals **Overcurrent trip**, then send a notification.

</details>

<details>
<summary>Live input and maintenance</summary>

Use **Return to Live Data**, **Freeze outputs** or **Blank outputs** from Maintenance or a Flow. After blanking, select a source to resume. To let the live source set brightness too, use **Yield pixel brightness to live input**.

Use **Repair** to switch to **Administrator** for **Identify PixLite** and the indicator LED controls. Indicator changes leave pixel output alone and revert to the saved configuration on restart.

</details>

## Run the preview

The public preview is **0.1.0**. A simpler setup, a shared pixel-grid icon and extra Insights charts are in local testing. These charts cover brightness, frame rate, new overruns and dropped frames, plus estimated LED power on the A4-S.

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

To contribute, follow **Play a scene** from the [Flow cards](drivers/pixlite/driver.flow.compose.json) through the [device handler](drivers/pixlite/device.ts) to the [PixLite client](lib/pixlite.ts) and [tests](test/pixlite.test.ts).

</details>

[Report an issue](https://github.com/advatekcommunitylabs/PixLite-Mk3-Homey/issues) with your controller model, firmware and Homey version. Leave out passwords, network addresses and device identifiers.

## Licence and trademarks

The app code is licensed under [Apache 2.0](LICENSE). Artwork, icons, product renders and trademarks are excluded from that grant. The sensor icons are [Material Design Icons by Pictogrammers](https://github.com/Templarian/MaterialDesign), distributed under Apache 2.0.

PixLite and the Advatek marks belong to [Advatek Lighting](https://www.advateklighting.com/). Homey and the Homey logo belong to Athom B.V. Their use identifies the intended platform and does not imply endorsement or certification.
