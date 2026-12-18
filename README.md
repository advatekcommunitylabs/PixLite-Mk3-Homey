# Homey Pro lighting with Advatek PixLite Mk3

![Advatek PixLite Mk3 for Homey Pro, showing the A4-S Mk3 pixel controller.](docs/pixlite.png)

Turn on the garden lights at sunset. When movie night starts, dim the home cinema without changing what's playing outside.

Add each PixLite Mk3 to Homey Pro as a separate device and give it a room and a name. Each controller plays one scene or playlist at a time. With two controllers, a garden playlist and a cinema scene can run at the same time, each with its own brightness and Homey Flows.

> **Development preview.** Testing on Homey Pro is pending. Athom has not certified this app. It is not available in the Homey App Store.

## An evening in the garden

![Play the Garden scene at 70% at sunset, dim to 35% at 9:30 pm and turn the lights off at midnight.](docs/flow.png)

Create three Homey Flows with a time or sunset trigger. For the first, choose **Play a scene at brightness** and select your saved scene and starting level. Use **Dim** and **Turn off** for the other two. Both leave playback running.

## Create your scenes

Design a lighting effect in Advatek's free, browser-based [SHOWTime Studio](https://www.advateklighting.com/tools/showtime-studio), or use [SHOWTime](https://www.advateklighting.com/software/showtime) on your PixLite to record a scene from a lighting console, media server or pixel mapping app. Save your scenes and playlists on the controller's microSD card. Homey starts the show and the PixLite plays it locally.

## What you need

- Homey Pro running Homey 12.9.0 or later and a PixLite Mk3 on the same local network.
- PixLite firmware 4.0.0 or later with API v1.10. Available readings depend on the model.
- A microSD card in each controller for saved shows.

## Connect and control

Once the preview is running, add **Advatek PixLite → PixLite Mk3** in Homey. Choose the discovered controller, compare its MAC address with the label and connect using an enabled Operator account. Passwords require HTTPS. Use plain HTTP only for a passwordless controller on a trusted network.

| To do this | Use |
| --- | --- |
| Start a show immediately | Choose a scene or playlist. The current brightness stays in effect, even at zero. |
| Change the whole installation to one colour | Use the colour picker. This replaces the running show. |
| Adjust a DMX output | Use its own brightness slider. Only ports set to DMX Output appear. |
| Freeze, blank or return to live input | Open the device’s maintenance actions or use a Flow. Blank stays blank until you select another source. |
| Return brightness control to a live source | Use **Yield pixel brightness to live input**. This is separate from switching to Live Data. |

Check the device for the current show, temperature and dropped frames. Where the hardware supports it, Homey also shows voltage, current and output faults.

<details>
<summary>Run the preview or contribute</summary>

Use Node.js 22.12+ and the [Homey CLI](https://apps.developer.homey.app/the-basics/getting-started/homey-cli). From the repository root, run

```sh
npm ci
npm run setup
npm run check
npm test
homey app validate --level verified
homey app run --remote
```

Remote mode runs discovery on the Homey Pro itself. For a first test, pair one controller and recall a known scene on a test installation. Check the filename and brightness separately. If discovery fails, check multicast access before trying manual entry.

Edit the manifests in `.homeycompose/` and `drivers/pixlite/`. Follow **Play a scene** from [the device handler](drivers/pixlite/device.ts) to [the playback request](lib/pixlite.ts) and [its tests](test/pixlite.test.ts).

</details>

[Report an issue](https://github.com/advatekcommunitylabs/PixLite-Mk3-Homey/issues) with your model, firmware and Homey version. Leave out passwords, network addresses and device identifiers.

The [PixLite® A4-S Mk3](https://www.advateklighting.com/en-us/products/a4-s-mk3) render and Advatek marks belong to Advatek Lighting. Homey and the Homey logo belong to Athom B.V. Use of the logo identifies the intended platform and does not imply endorsement.
