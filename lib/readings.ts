import { en } from './i18n';
import {
  State,
  active,
  brightness,
  filename,
  isA4S,
  modelCode,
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
  return /^(show_signal$|output_fps(\.|$)|show_storage$|frame_(drops|overruns)(\.|$)|port_fuse\.|measure_(current|voltage)\.pixel)/.test(
    id,
  );
}

export function outputWarning(fuses: Map<string, string>, mode: Reading['value']) {
  for (const [id, state] of fuses) {
    if (state === en('state.overcurrent_trip')) return en('state.fuse_warning', { port: id.split('pixel')[1] });
  }
  if (mode === en('state.blank')) return en('state.blanked_warning');
  return null;
}

export function insightsOnly(id: string) {
  return /^(controller_cpu$|pixel_watts(\.|$)|measure_power$)/.test(id);
}

export function isSensor(id: string) {
  return (
    insightsOnly(id) ||
    /^(show_signal$|output_fps(\.|$)|measure_temperature\.cpu$|frame_(drops|overruns)(\.|$)|measure_(voltage|current)\.|port_fuse\.)/.test(
      id,
    )
  );
}

// Homey sorts Insights by title. Keep display names separate from existing Flow tokens.
export function displayTitle(id: string, title?: string) {
  if (id === 'pixel_watts') return en('state.power_all_leds');
  if (id === 'measure_power') return en('state.power_controller');
  if (id.startsWith('output_fps.')) return en('state.dmx_output_rate', { port: id.split('.')[1] });
  if (!title) return;
  if (id === 'measure_current.outputs') return en('state.power_total_current');
  const bank = /^measure_voltage\.bank(\d+)$/.exec(id);
  if (bank) return en('state.power_bank', { bank: bank[1] });
  const port = /^(measure_current|measure_voltage|pixel_watts)\.pixel(\d+)$/.exec(id);
  if (port) return en(port[1] === 'measure_current' ? 'state.power_port_current' : port[1] === 'measure_voltage' ? 'state.power_port_voltage' : 'state.power_port_watts', { port: port[2] });
  return title;
}

// Flow arguments keep stable capability IDs while labels explain the units.
export function readingLabel(id: string, title?: string) {
  const labels: Record<string, string> = {
    show_mode: en('state.operating_mode'),
    show_storage: en('state.memory_card'),
    show_health: en('state.controller_status'),
    show_signal: en('state.pixel_input_rate'),
    'measure_temperature.cpu': en('state.cpu_temperature_unit'),
    frame_drops: en('state.dropped_pixel_frames'),
    frame_overruns: en('state.pixel_overruns'),
    dim: en('state.brightness_unit'),
    light_hue: en('state.hue_unit'),
    light_saturation: en('state.saturation_unit'),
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
  if (id.startsWith('port_fuse.')) {
    const port = /pixel(\d+)$/.exec(id)?.[1];
    return title && port ? en('state.flow_port_power', { port }) : en('state.output');
  }
  const metric = title ?? en('state.output');
  const suffix = unit[id.split('.')[0]];
  return labels[id] ?? (suffix ? en('state.metric_with_unit', { metric, unit: suffix.slice(2, -1) }) : metric);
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
  return [...scenes, ...playlists.map(({ id, name }) => ({ id, name: en('state.playlist_name', { name }) }))];
}

// The visible wheel lists both file types. The hidden legacy control only accepts playlists.
export function pickerSelection(type: string, files: string[], status: State) {
  const file = active(status);
  return files.includes(file) && (type === 'scene' || /\.pl$/i.test(file)) ? file : 'none';
}

// Advatek data sheets, 26 February 2026, p. 3. These are controller maxima,
// independent of pixel brightness. The T-series manuals specify VA only.
function controllerWatts(dev: State) {
  if (dev.pwrOut === true) return;
  const model = modelCode(dev);
  if (model === 'E4-S') return 2.5;
  if (model === 'E16-S') return 3.5;
}

export function powerNote(dev: State) {
  // Homey truncates this label after two lines, including in the detail view.
  const watts = controllerWatts(dev);
  if (watts !== undefined) return en('state.controller_only', { watts });
  if (isA4S(dev) && dev.pwrOut === true) return en('state.leds_powered_only');
  return en('state.wattage_not_specified');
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
      ? en('state.playlist')
      : en('state.scene')
    : status.mode === 'playback'
      ? status.params?.op === 'Color'
        ? en('state.colour')
        : status.params?.op
      : modes[status.mode as keyof typeof modes];
  const dim = brightness(status, stats);
  add('dim', dim);
  add('onoff', dim === null ? null : dim > 0);
  add('show_mode', mode);
  const item = status.state?.file;
  const inPlaylist =
    mode === en('state.playlist') && !status.state?.err && filename(item) && /\.scn$/i.test(item);
  const playing = showName(inPlaylist ? item : file);
  add('now_playing', file ? (status.state?.paus ? en('state.paused_name', { name: playing }) : playing) : en('state.none'));
  add('measure_temperature.cpu', number(stats.dev?.temp?.current));
  add('show_health', playbackError(status) ?? status.status);
  const a4 = isA4S(dev);
  for (let i = 0; a4 && i < Math.min(dev.pwrBanksIn, 64); i++) {
    add(
      'measure_voltage.bank' + (i + 1),
      number(stats.dev?.bankVolt?.[i], 1000),
      en('state.bank_voltage', { bank: i + 1 }),
    );
  }
  const power = stats.pixPwrOuts ?? {};
  // Total only the measured outputs. Externally powered LEDs are outside the controller.
  if (a4 && dev.pwrOut && dev.pixPorts === 4) {
    const amps = [1, 2, 3, 4].map((n) => number(power.current?.[n - 1], 1000));
    const total = amps.every((v) => typeof v === 'number')
      ? Math.round(amps.reduce((sum, v) => sum + v, 0) * 1000) / 1000
      : null;
    add('measure_current.outputs', total, en('state.total_output_current'));
  }

  for (let i = 0; a4 && i < Math.min(dev.pixPorts, 4); i++) {
    const suffix = '.pixel' + (i + 1),
      title = en('state.pixel_number', { port: i + 1 });
    if (dev.pwrPixVolts === true)
      add('measure_voltage' + suffix, number(power.voltage?.[i], 1000), en('state.pixel_voltage', { port: i + 1 }));
    if (dev.pwrOut !== true) continue;
    add('measure_current' + suffix, number(power.current?.[i], 1000), en('state.pixel_current', { port: i + 1 }));
    const state: Record<string, string> = {
      Good: en('state.active'),
      Inactv: en('state.bank_unpowered'),
      OvrCur: en('state.overcurrent_trip'),
    };
    const good = power.fuseGood?.[i];
    add(
      'port_fuse' + suffix,
      state[power.stat?.[i]] ?? (typeof good === 'boolean' ? (good ? en('state.active') : en('state.inactive')) : null),
      en('state.pixel_fuse', { port: i + 1 }),
    );
  }
  const dmx = outputs(dev, config);
  add('output_fps', number(stats.pixData?.outFrmRate), en('state.pixel_output_frame_rate'));
  for (const n of dmx)
    add(
      'output_fps.' + n,
      number(stats.auxData?.outFrmRate?.[n - 1]),
      en('state.dmx_frame_rate', { port: n }),
    );
  add('frame_overruns', number(stats.pixData?.overrun));
  add('frame_drops', number(stats.pixData?.overrunDrop));
  for (const n of dmx) {
    const fc = brightness(status, stats, 'Aux:' + n);
    if (fc !== null || retain.includes('aux_level.' + n))
      add('aux_level.' + n, fc === null ? null : Math.round(fc * 100), en('state.dmx_brightness', { port: n }));
    add('frame_overruns.' + n, number(stats.auxData?.overrun?.[n - 1]), en('state.dmx_overruns', { port: n }));
    add('frame_drops.' + n, number(stats.auxData?.overrunDrop?.[n - 1]), en('state.dmx_drops', { port: n }));
  }
  add('show_signal', number(stats.pixData?.inFrmRate));
  const card = status.store?.find((v: State) => v.typ === 'MicroSD');
  add('show_storage', card?.fs ?? (status.store?.length === 0 ? en('state.no_card') : null));
  // Never add the individual LED loads to Homey's household total.
  const cpu = number(stats.dev?.cpu);
  add('controller_cpu', cpu !== null && cpu >= 0 && cpu <= 100 ? cpu : null, en('state.cpu_usage'));
  const watts = controllerWatts(dev);
  if (watts !== undefined) add('measure_power', watts, en('state.controller_estimate'));
  if (a4 && dev.pwrOut === true && dev.pixPorts === 4) {
    const ports = [0, 1, 2, 3].map((i) => ledWatts(dev, stats, i));
    const total = ports.every((v) => v !== null) ? ports.reduce((sum, v) => sum + v, 0) : null;
    const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
    add('pixel_watts', round(total), en('state.estimated_led_power'));
    ports.forEach((v, i) =>
      add('pixel_watts.pixel' + (i + 1), round(v), en('state.estimated_led_power_port', { port: i + 1 })),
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
