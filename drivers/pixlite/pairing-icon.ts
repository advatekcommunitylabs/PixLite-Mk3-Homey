import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { modelCode, type State } from '../../lib/pixlite';

export function pairingIcon(info: State, available = existsSync) {
  const model = modelCode(info);
  // Keep these separate from the legacy grid aliases used by existing devices.
  if (model && ['A4-S', 'E4-S', 'E16-S', 'T8-S', 'T16X-S'].includes(model)) {
    const file = `model-${model.toLowerCase()}.svg`;
    if (available(join(__dirname, 'assets', file))) return { icon: '/' + file };
  }
  return { iconOverride: 'light-led-strip', icon: '/pixel-strip.svg' };
}
