# Control pixel LEDs with Homey Pro and Advatek PixLite Mk3

![Recall pixel LED scenes with Homey Pro.](docs/pixlite.png)

Use Homey Pro to start a scene or playlist, adjust brightness or automate your pixel LEDs with a Flow. One PixLite Mk3 is enough to run a show.

> **Development preview.** Testing on Homey Pro is pending. Athom has not certified this app. It is not available in the Homey App Store.

## Example with one PixLite

![Play the Garden scene at 70% at sunset, dim to 35% at 9:30 pm and turn the lights off at midnight.](docs/flow.png)

Create three Homey Flows with a time or sunset trigger. For the first, choose **Play a scene at brightness** and select your saved scene and starting level. Use **Dim** and **Turn off** for the other two. Both leave playback running.

## Example with two PixLites

Keep a garden playlist running while a movie starts in the home cinema. Each PixLite plays one scene or playlist at a time, so use a second controller for the cinema scene. Add each controller to its own room in Homey to control the two shows independently.

## Create your scenes

1. Insert a microSD card into your PixLite. You can pair and adjust brightness and colour without a card.
2. Create a scene in Advatek's free [SHOWTime Studio](https://www.advateklighting.com/tools/showtime-studio) and upload it to your PixLite. Already use another lighting app? Open [SHOWTime](https://www.advateklighting.com/software/showtime) in the PixLite web interface to record its effects.
3. Save the scene to the card. To play several scenes in sequence, create a playlist in SHOWTime.
4. Open your PixLite in Homey and select a saved scene or playlist to start playback.

## What you need

- Homey Pro running Homey 12.9.0 or later and a PixLite Mk3 on the same local network.
- PixLite firmware 4.0.0 or later with API v1.10. Available readings depend on the model.
- A microSD card in each controller for saved shows.

## Connect and control

Once the preview is running, add **Advatek PixLite → PixLite Mk3** in Homey. Choose the discovered controller, compare its MAC address with the label and use Operator for lighting or Administrator for additional maintenance controls. Leave the password blank unless you set one for that account on the PixLite. Homey checks the controller over HTTPS and reuses one secure WebSocket for commands and monitoring. Passwords require a secure connection. Use plain HTTP only for a passwordless controller on a trusted network.

| To do this | Use |
| --- | --- |
| Start a show immediately | Open the picker and choose a scene. Playlists appear below the scenes, marked **Playlist**. Playback keeps the current brightness or restores the last level when off. |
| Change the whole installation to one colour | Use the colour picker. This replaces the running show. |
| Adjust a DMX output | Use its own brightness slider. Only ports set to DMX Output appear. |
| Freeze, blank or return to live input | Open the device’s maintenance actions or use a Flow. Blank stays blank until you select another source. |
| Find a controller | In Maintenance, choose **Identify PixLite** to flash its status LED for 10 seconds. This stops Identify on other PixLites on the subnet. |
| Show or hide the controller LEDs | Use the indicator buttons in Maintenance. They affect the status and Ethernet link LEDs without changing pixel output. |
| Return brightness control to a live source | Use **Yield pixel brightness to live input**. This is separate from switching to Live Data. |

Identify and indicator buttons require Administrator access. Use **Repair** to change accounts. Homey applies LED changes without saving the controller configuration. A restart restores the last saved settings.

In **Advanced settings**, each PixLite has its own switch-off fade (2 seconds), content V-fade (1 second) and colour fade (1 second). Set any fade to zero for an instant change. The V-fade applies to scene and playlist selection, Next and Previous. Saved playlist timings stay intact.

If there is no saved brightness, Homey uses **Default brightness** (100%). Scene and playlist recall respect a live input holding brightness at zero unless you enable **Override live blackout on recall**. A Flow with an explicit brightness always uses that level, including 0%.

Homey shows what’s playing, along with temperature and dropped frames when available. The A4-S Mk3 also shows supply voltage, fuse status and current per output. Total output current sums all four outputs and excludes separately powered LEDs.

Homey timestamps show when values changed. Use **Pixel output power status changed** in a Flow and check for **Overcurrent trip** to send a fuse alert. Frame counters are cumulative. Use the Flow triggers for new overruns or drops to detect recent problems.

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

## Licence

The app source code is licensed under [Apache 2.0](LICENSE). Artwork, icons, product renders and trademarks are excluded. The sensor icons are [Material Design Icons](https://github.com/Templarian/MaterialDesign) by Pictogrammers, distributed under Apache 2.0.

The [PixLite® A4-S Mk3](https://www.advateklighting.com/en-us/products/a4-s-mk3) render and Advatek marks belong to Advatek Lighting. Homey and the Homey logo belong to Athom B.V. Use of the logo identifies the intended platform and does not imply endorsement.
