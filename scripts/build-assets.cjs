const { copyFileSync, cpSync, mkdirSync } = require('node:fs');

const source = 'drivers/pixlite';
const output = `.homeybuild/${source}`;
// Keep Add Device and Repair in sync even when building without the Homey CLI.
for (const view of ['pair', 'repair']) {
  cpSync(`${source}/pair`, `${output}/${view}`, { recursive: true });
}

// Earlier pairings store an icon filename. Keep those paths pointing at the shared Mk3 grid.
mkdirSync(`${output}/assets`, { recursive: true });
copyFileSync(`${source}/assets/pixel-strip.svg`, `${output}/assets/pixel-strip.svg`);
for (const icon of ['icon', 'pixel-matrix', 'e4-s', 'e16-s', 'transmitter']) {
  copyFileSync(`${source}/assets/icon.svg`, `${output}/assets/${icon}.svg`);
}
