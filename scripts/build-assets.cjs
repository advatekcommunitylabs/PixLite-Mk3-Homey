const { copyFileSync, cpSync, mkdirSync } = require('node:fs');

const source = 'drivers/pixlite';
const output = `.homeybuild/${source}`;
cpSync(`${source}/pair`, `${output}/repair`, { recursive: true });

// Earlier pairings store an icon filename. Keep those paths pointing at the shared Mk3 grid.
mkdirSync(`${output}/assets`, { recursive: true });
for (const icon of ['icon', 'pixel-matrix', 'e4-s', 'e16-s', 'transmitter']) {
  copyFileSync(`${source}/assets/icon.svg`, `${output}/assets/${icon}.svg`);
}
