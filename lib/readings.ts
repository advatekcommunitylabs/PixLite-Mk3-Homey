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
export type Reading = {
  value: string | number | boolean | null;
  title?: string;
};

// Change only the panel. Keep the same capability IDs for history and Flows.
export function isDetail(id: string) {
  return /^(show_signal$|output_fps\.|show_storage$|frame_(drops|overruns)(\.|$)|port_fuse\.|measure_(current|voltage)\.pixel)/.test(
    id,
  );
}

export function outputWarning(fuses: Map<string, string>, mode: Reading['value']) {
  for (const [id, state] of fuses) {
    if (state === 'Overcurrent trip') return 'Fuse tripped on output ' + id.split('pixel')[1] + '.';
  }
  if (mode === 'Blank') return 'Output blanked. Choose a scene, colour or live input to resume.';
  return null;
}

export function insightsOnly(id: string) {
  return /^(controller_cpu$|output_fps$|pixel_watts(\.|$)|measure_power$)/.test(id);
}

export function isSensor(id: string) {
  return (
    insightsOnly(id) ||
    /^(show_signal$|output_fps\.|measure_temperature\.cpu$|frame_(drops|overruns)(\.|$)|measure_(voltage|current)\.|port_fuse\.)/.test(
      id,
    )
  );
}

// Homey sorts Insights by title. Keep display names separate from existing Flow tokens.
export function displayTitle(id: string, title?: string) {
  if (id === 'pixel_watts') return 'Power · All LEDs (est.)';
  if (id === 'measure_power') return 'Power · Controller (max)';
  if (id.startsWith('output_fps.')) return 'DMX ' + id.split('.')[1] + ' output rate';
  if (!title) return;
  if (/^(measure_current|measure_voltage|pixel_watts)\./.test(id))
    return (
      'Power · ' + title.replace(/^Pixel /, 'Output ').replace('estimated LED power', 'LEDs (est.)')
    );
  return title;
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
    controller_cpu: ' (%)',
    output_fps: ' (fps)',
    pixel_watts: ' (W)',
    measure_power: ' (W)',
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

// The visible wheel lists both file types. The hidden legacy control only accepts playlists.
export function pickerSelection(type: string, files: string[], status: State) {
  const file = active(status);
  return files.includes(file) && (type === 'scene' || /\.pl$/i.test(file)) ? file : 'none';
}

// Advatek data sheets, 26 February 2026, p. 3. These are controller maxima,
// independent of pixel brightness. The T-series manuals specify VA only.
function controllerWatts(dev: State) {
  if (dev.pwrOut === true || typeof dev.prodName !== 'string') return;
  const model = /^(?:PixLite\s+)?(E4-S|E16-S)(?:\s+Mk3)?$/i.exec(dev.prodName.trim());
  if (model) return model[1].toUpperCase() === 'E4-S' ? 2.5 : 3.5;
}

export function powerNote(dev: State) {
  // Homey truncates this label after two lines, including in the detail view.
  const watts = controllerWatts(dev);
  if (watts !== undefined) return `Controller only (${watts} W max)`;
  if (isA4S(dev) && dev.pwrOut === true) return 'LEDs powered by PixLite only';
  return 'Wattage not specified';
}

// Use voltages and currents from this sample only. A single supply bank is
// a proxy for port voltage on A4-S hardware without per-port voltage sensing.
function ledWatts(dev: State, stats: State, port: number) {
  const mv =
    dev.pwrPixVolts === true
      ? stats.pixPwrOuts?.voltage?.[port]
      : dev.pwrBanksIn === 1
        ? stats.dev?.bankVolt?.[0]
        : null;
  const ma = stats.pixPwrOuts?.current?.[port];
  if (!Number.isFinite(mv) || !Number.isFinite(ma) || mv < 0 || ma < 0) return null;
  return (mv * ma) / 1_000_000;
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
  const playing = showName(inPlaylist ? item : file);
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
  add('show_signal', number(stats.pixData?.inFrmRate));
  const card = status.store?.find((v: State) => v.typ === 'MicroSD');
  add('show_storage', card?.fs ?? (status.store?.length === 0 ? 'No card' : null));
  add('frame_overruns', number(stats.pixData?.overrun));
  add('frame_drops', number(stats.pixData?.overrunDrop));
  const dmx = outputs(dev, config);
  for (const n of dmx) {
    const fc = brightness(status, stats, 'Aux:' + n);
    if (fc !== null || retain.includes('aux_level.' + n))
      add('aux_level.' + n, fc === null ? null : Math.round(fc * 100), 'DMX ' + n + ' brightness');
    add('frame_overruns.' + n, number(stats.auxData?.overrun?.[n - 1]), 'DMX ' + n + ' overruns');
    add('frame_drops.' + n, number(stats.auxData?.overrunDrop?.[n - 1]), 'DMX ' + n + ' drops');
  }
  // Never add the individual LED loads to Homey's household total.
  const cpu = number(stats.dev?.cpu);
  add('controller_cpu', cpu !== null && cpu >= 0 && cpu <= 100 ? cpu : null, 'CPU usage');
  add('output_fps', number(stats.pixData?.outFrmRate), 'Pixel output frame rate');
  for (const n of dmx)
    add(
      'output_fps.' + n,
      number(stats.auxData?.outFrmRate?.[n - 1]),
      'DMX ' + n + ' output frame rate',
    );
  const watts = controllerWatts(dev);
  if (watts !== undefined) add('measure_power', watts, 'Controller estimate (max)');
  if (a4 && dev.pwrOut === true && dev.pixPorts === 4) {
    const ports = [0, 1, 2, 3].map((i) => ledWatts(dev, stats, i));
    const total = ports.every((v) => v !== null) ? ports.reduce((sum, v) => sum + v, 0) : null;
    const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
    add('pixel_watts', round(total), 'Estimated LED power');
    ports.forEach((v, i) =>
      add('pixel_watts.pixel' + (i + 1), round(v), 'Output ' + (i + 1) + ' estimated LED power'),
    );
  }
  // Only report a colour from a top-level solid, never a playlist item.
  if (
    status.mode === 'playback' &&
    status.params?.op === 'Color' &&
    status.params.color?.length >= 3
  ) {
    const [r, g, b] = status.params.color,
      max = Math.max(r, g, b),
      diff = max - Math.min(r, g, b);
    // Grey and white have no hue. Keep the picker's selection until saturation returns.
    if (diff > 0) {
      const h = max === r ? (g - b) / diff : max === g ? 2 + (b - r) / diff : 4 + (r - g) / diff;
      add('light_hue', ((h + 6) % 6) / 6);
    }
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

// Keep the last complete minute between samples. A counter reset or a gap starts a new window.
export class MinuteCounter {
  private start?: { at: number; count: number };
  private last?: { at: number; count: number };
  private rate: number | null = null;

  sample(count: Reading['value'] | undefined, at: number) {
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
      this.start = this.last = undefined;
      return (this.rate = null);
    }
    const current = { at, count };
    if (
      !this.start ||
      !this.last ||
      count < this.last.count ||
      at < this.last.at ||
      at - this.last.at > 15000
    ) {
      this.start = current;
      this.rate = null;
    } else if (at - this.start.at >= 60000) {
      this.rate = Math.round(((count - this.start.count) * 60000) / (at - this.start.at));
      this.start = current;
    }
    this.last = current;
    return this.rate;
  }
}
