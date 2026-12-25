# Release verification

This checklist supports the [Homey certification guidelines](https://apps.developer.homey.app/app-store/guidelines) and [publishing guidance](https://apps.developer.homey.app/app-store/publishing). It is not a claim of certification.

## Required for first public release

- [ ] Confirm an Engineering-approved, normally installable PixLite Mk3 firmware release supports API v1.10. The app requires firmware 4.0.0 or newer with this API; a reviewer-only preview is not a public firmware release.
- [ ] Agree the physical controller coverage for A4-S, E4-S, E16-S, T8-S and T16X-S with the Homey reviewer. Provide appropriate test devices, compatible firmware and a small sample scene/playlist.
- [ ] Verify first-time pairing and the official model icon on a spare; verify duplicate detection, Repair, and existing custom device names/icons on an in-place update.
- [ ] Verify safe lighting actions in the native app and Flow: brightness, scene/playlist recall, pause/resume, live input and readback. Check external controller changes, disconnect/reconnect and clear error states. Exercise advanced settings on an idle device.
- [ ] Review native Homey mobile dashboard appearance in light/dark modes: widget, scene/playlist list, readings and app icon. The Homey Web App verifies device controls and Flows, not mobile dashboard widgets.
- [ ] Run typecheck, automated regression, Homey verified and publish validation and package inspection against the exact candidate. Retain the previous tested archive for rollback outside the source tree. Confirm no generated files, credentials or prior archives are included.
- [ ] Confirm App Store copy, brand imagery, model icons, author/organisation, support link and third-party licences. Use current screenshots without personal controller names, IP addresses or settings.
- [ ] Confirm English copy and translations are consistent. Only declare additional languages after completed locale files, static SDK metadata, Store descriptions and native visual checks pass together. Arabic requires RTL visual checks in the actual Homey app, not just pseudolocalisation.
- [ ] Confirm the Developer Tools test link and review status. Submit the exact verified package only after the review/test plan is agreed; do not auto-publish while certification or public firmware availability is pending.

## Known test scope

A4-S and E16-S have been bench-tested. E4-S, T8-S and T16X-S need physical verification. Automated tests exercise identification, capabilities, connection recovery, device/Flow identifiers, localisation and custom web views. Simulated WebKit checks are not a substitute for native pairing, mobile widgets or visible lighting.

Indicator LED saves on E16-S have previously coincided with playback frame issues. Recheck this with final firmware while idle and during a show; document the limitation or prevent the disruptive settings operation before public release if it persists.
