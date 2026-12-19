import {
  State,
  active,
  brightness,
  filename,
  isA4S,
  modes,
  outputs,
  playbackError,
} from './pixlite';
export type Reading = { value: string | number | boolean | null; title?: string };

export function isSensor(id: string) {
  return /^(show_signal$|measure_temperature\.cpu$|frame_(drops|overruns)(\.|$)|measure_(voltage|current)\.|port_fuse\.)/.test(
    id,
  );
}

// Flow arguments keep stable capability IDs while labels explain the units.
export function readingLabel(id: string, title?: string) {
  const labels: Record<string, string> = {
    show_mode: 'Operating mode',
    show_storage: 'Memory card',
    show_health: 'Controller status',
    show_signal: 'Pixel input (frames per second)',
    'measure_temperature.cpu': 'CPU temperature (°C)',
    frame_drops: 'Dropped pixel frames',
    frame_overruns: 'Pixel overruns',
    dim: 'Pixel brightness (0 to 1)',
    light_hue: 'Hue (0 to 1)',
    light_saturation: 'Saturation (0 to 1)',
  };
  const unit: Record<string, string> = {
    measure_voltage: ' (V)',
    measure_current: ' (A)',
    aux_level: ' (%)',
  };
  // Existing Flows may compare the source token by its original name.
  if (id.startsWith('port_fuse.')) return title?.replace(/ fuse$/, ' power') ?? 'Output';
  return labels[id] ?? (title ?? 'Output') + (unit[id.split('.')[0]] ?? '');
}

function showName(file: string) {
  return (
    file
      .replace(/\.(scn|pl)$/i, '')
      .replace(/^Homey +(?=\S)/, '')
      .trim() || file
  );
}

// Only shorten display labels. Stored Flow arguments and device commands use exact filenames.
export function showChoices(files: string[]) {
  const labels = files.map(showName);
  const counts = new Map<string, number>();
  for (const name of labels) counts.set(name, (counts.get(name) ?? 0) + 1);
  return files
    .map((id, i) => ({ id, name: counts.get(labels[i]) === 1 ? labels[i] : id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Keep the two groups separate even if a playlist sorts before the first scene.
export function pickerChoices(files: string[]) {
  const scenes = showChoices(files.filter((f) => /\.scn$/i.test(f)));
  const playlists = showChoices(files.filter((f) => /\.pl$/i.test(f)));
  return [...scenes, ...playlists.map(({ id, name }) => ({ id, name: 'Playlist · ' + name }))];
}

export function readings(
  dev: State,
  config: State,
  status: State,
  stats: State,
  retain: string[] = [],
) {
  const result: Record<string, Reading> = {};
  const add = (id: string, value: Reading['value'], title?: string) => {
    // A failed poll can clear a supported sensor without breaking its Flow bindings.
    if (value == null && isSensor(id) && !retain.includes(id)) return;
    result[id] = { value: value ?? null, title };
  };
  const number = (v: unknown, divisor = 1) =>
    typeof v === 'number' && Number.isFinite(v) ? v / divisor : null;
  const file = active(status);
  const mode = file
    ? /\.pl$/i.test(file)
      ? 'Playlist'
      : 'Scene'
    : status.mode === 'playback'
      ? status.params?.op === 'Color'
        ? 'Colour'
        : status.params?.op
      : modes[status.mode as keyof typeof modes];
  const dim = brightness(status, stats);
  add('dim', dim);
  add('onoff', dim === null ? null : dim > 0);
  add('show_mode', mode);
  const item = status.state?.file;
  const inPlaylist =
    mode === 'Playlist' && !status.state?.err && filename(item) && /\.scn$/i.test(item);
  const playing = inPlaylist ? showName(item) + ' (' + showName(file) + ')' : showName(file);
  add('now_playing', file ? playing + (status.state?.paus ? ' (paused)' : '') : 'None');
  add('measure_temperature.cpu', number(stats.dev?.temp?.current));
  const a4 = isA4S(dev);
  for (let i = 0; a4 && i < Math.min(dev.pwrBanksIn, 64); i++) {
    add(
      'measure_voltage.bank' + (i + 1),
      number(stats.dev?.bankVolt?.[i], 1000),
      'Bank ' + (i + 1) + ' voltage',
    );
  }
  const power = stats.pixPwrOuts ?? {};
  for (let i = 0; a4 && i < Math.min(dev.pixPorts, 4); i++) {
    const suffix = '.pixel' + (i + 1),
      title = 'Pixel ' + (i + 1);
    if (dev.pwrPixVolts === true)
      add('measure_voltage' + suffix, number(power.voltage?.[i], 1000), title + ' voltage');
    if (dev.pwrOut !== true) continue;
    add('measure_current' + suffix, number(power.current?.[i], 1000), title + ' current');
    const state: Record<string, string> = {
      Good: 'Active',
      Inactv: 'Bank unpowered',
      OvrCur: 'Overcurrent trip',
    };
    const good = power.fuseGood?.[i];
    add(
      'port_fuse' + suffix,
      state[power.stat?.[i]] ?? (typeof good === 'boolean' ? (good ? 'Active' : 'Inactive') : null),
      title + ' fuse',
    );
  }
  // Total only the measured outputs. Externally powered LEDs are outside the controller.
  if (a4 && dev.pwrOut && dev.pixPorts === 4) {
    const amps = [1, 2, 3, 4].map((n) => result['measure_current.pixel' + n]?.value);
    const total = amps.every((v) => typeof v === 'number')
      ? Math.round(amps.reduce((sum, v) => sum + v, 0) * 1000) / 1000
      : null;
    add('measure_current.outputs', total, 'Total output current');
  }
  add('show_health', playbackError(status) ?? status.status);
  add('frame_overruns', number(stats.pixData?.overrun));
  add('frame_drops', number(stats.pixData?.overrunDrop));
  for (const n of outputs(dev, config)) {
    const fc = brightness(status, stats, 'Aux:' + n);
    if (fc !== null || retain.includes('aux_level.' + n))
      add('aux_level.' + n, fc === null ? null : Math.round(fc * 100), 'DMX ' + n + ' brightness');
    add('frame_overruns.' + n, number(stats.auxData?.overrun?.[n - 1]), 'DMX ' + n + ' overruns');
    add('frame_drops.' + n, number(stats.auxData?.overrunDrop?.[n - 1]), 'DMX ' + n + ' drops');
  }
  add('show_signal', number(stats.pixData?.inFrmRate));
  const card = status.store?.find((v: State) => v.typ === 'MicroSD');
  add('show_storage', card?.fs ?? (status.store?.length === 0 ? 'No card' : null));
  // Only report a colour from a top-level solid, never a playlist item.
  if (
    status.mode === 'playback' &&
    status.params?.op === 'Color' &&
    status.params.color?.length >= 3
  ) {
    const [r, g, b] = status.params.color,
      max = Math.max(r, g, b),
      diff = max - Math.min(r, g, b);
    const h = max === r ? (g - b) / diff : max === g ? 2 + (b - r) / diff : 4 + (r - g) / diff;
    add('light_hue', diff ? ((h + 6) % 6) / 6 : 0);
    add('light_saturation', max ? diff / max : 0);
  }
  return result;
}

export function change(id: string, old: Reading['value'], value: Reading['value']) {
  if (value == null || old == null || old === value) return;
  const key = id.split('.')[0];
  if (key === 'frame_drops' || key === 'frame_overruns') {
    if (Number(value) > Number(old))
      return {
        id: key === 'frame_drops' ? 'drops_added' : 'overruns_added',
        value: String(Number(value) - Number(old)),
      };
    return;
  }
  const events: Record<string, string> = {
    port_fuse: 'fuse_changed',
    show_health: 'health_changed',
    show_storage: 'storage_changed',
    show_mode: 'mode_changed',
  };
  if (events[key]) return { id: events[key], value: String(value) };
}
