const { copyFileSync, cpSync, mkdirSync, readdirSync } = require('node:fs');

cpSync('locales', '.homeybuild/locales', { recursive: true });

const source = 'drivers/pixlite';
const output = `.homeybuild/${source}`;
// Keep Add Device and Repair in sync even when building without the Homey CLI.
for (const view of ['pair', 'repair']) {
  cpSync(`${source}/pair`, `${output}/${view}`, { recursive: true });
}

// Earlier pairings store an icon filename. Keep those paths pointing at the shared Mk3 grid.
mkdirSync(`${output}/assets`, { recursive: true });
for (const file of readdirSync(`${source}/assets`)) {
  if (file.endsWith('.svg') || ['LICENSE.homey-vectors', 'NOTICE.homey-vectors.txt'].includes(file)) copyFileSync(`${source}/assets/${file}`, `${output}/assets/${file}`);
}
for (const icon of ['icon', 'pixel-matrix', 'e4-s', 'e16-s', 'transmitter']) {
  copyFileSync(`${source}/assets/icon.svg`, `${output}/assets/${icon}.svg`);
}
