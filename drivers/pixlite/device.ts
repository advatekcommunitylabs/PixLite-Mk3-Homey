import Homey from 'homey';
import { discover } from '../../lib/discovery';
import { PixLite, State, actions, active, level, playback, solid } from '../../lib/pixlite';
import { Connection, AccessError } from '../../lib/transport';
import { change, isSensor, outputs, readings, readingLabel, Reading } from '../../lib/readings';

class Device extends Homey.Device {
  private api!: PixLite;
  private dev: State = {};
  private config: State = {};
  private status: State = {};
  private stats: State = {};
  private values: Record<string, Reading> = {};
  private files: string[] = [];
  private pickerKey?: string;
  private lastConfig = 0;
  private lastStats = 0;
  private lastLevel = 1;
  private online?: boolean;
  private stopped = false;
  private needsRepair = false;
  private timer?: NodeJS.Timeout;
  private tail = Promise.resolve();
  private scan = new AbortController();
  private sliders = new Set<string>();

  async onInit() {
    this.api = new PixLite(this.getStoreValue('connection'));
    this.lastLevel = this.getStoreValue('lastLevel') || 1;
    this.registerMultipleCapabilityListener(
      ['onoff', 'dim', 'light_hue', 'light_saturation'],
      async (v) => this.control(() => this.light(v)),
      150,
    );
    for (const type of ['scene', 'playlist']) {
      this.registerCapabilityListener('show_' + type, async (file) => {
        if (file !== 'none') await this.flow('play_' + type, { file: { id: file } });
      });
    }
    for (const mode of ['live', 'blank', 'freeze'])
      this.registerCapabilityListener('button.' + mode, async () => {
        await this.flow(mode, {});
      });
    await this.poll();
  }

  // A failed action must not block the next command or another controller.
  private queue<T>(task: () => Promise<T>) {
    const job = this.tail.then(() => {
      if (this.stopped) throw Error('Device removed.');
      return task();
    });
    this.tail = job.then(
      () => {},
      () => {},
    );
    return job;
  }
  private async trigger(id: string, source: string, value: string) {
    await this.homey.flow
      .getDeviceTriggerCard(id)
      .trigger(this, { source, value }, {})
      .catch(() => this.error('Flow trigger failed: ' + id));
  }
  private async connection(ok: boolean) {
    if (this.online === ok) return;
    const first = this.online === undefined;
    this.online = ok;
    if (ok) await this.setAvailable();
    else
      await this.setUnavailable(
        this.needsRepair
          ? 'Check the controller account and password in Repair.'
          : 'Check that the controller is powered on and connected to the same network.',
      );
    if (!first) await this.trigger('connection_changed', 'Controller', ok ? 'Online' : 'Offline');
  }
  async reconnect(c: Connection) {
    await this.queue(async () => {
      await this.setStoreValue('connection', c);
      this.needsRepair = false;
      this.api = new PixLite(c);
      this.lastConfig = 0;
      await this.refresh(true);
    });
  }
  private async poll() {
    if (this.stopped) return;
    try {
      await this.queue(async () => {
        if (this.needsRepair) return;
        if (this.online === false) {
          const c = this.api.connection;
          const hit = (await discover(this.scan.signal).catch(() => [])).find(
            (d) => d.mac === c.mac,
          );
          if (hit && hit.ip !== c.ip) {
            const candidate = new PixLite({ ...c, ip: hit.ip });
            await candidate.identity();
            this.api = candidate;
            await this.setStoreValue('connection', candidate.connection);
          }
        }
        await this.refresh(this.online !== true);
      });
    } catch (error) {
      if (error instanceof AccessError) this.needsRepair = true;
      if (!this.stopped) await this.connection(false);
    } finally {
      if (!this.stopped)
        this.timer = this.homey.setTimeout(() => this.poll(), this.online ? 5000 : 30000);
    }
  }
  private async refresh(force = false) {
    const now = Date.now();
    this.dev = await this.api.identity();
    if (force || now - this.lastConfig >= 60000) {
      this.config = await this.api.config();
      this.lastConfig = now;
      this.files = await this.api.files().catch(() => []);
    }
    const s = await this.api.status();
    if (force || now - this.lastStats >= 10000) {
      this.stats = await this.api.statistics().catch(() => ({}));
      this.lastStats = now;
    }
    const next = readings(this.dev, this.config, s, this.stats);
    const previous = active(this.status);
    const initial = this.online !== true;
    this.status = s;
    await this.pickers();
    for (const id of this.getCapabilities()) {
      if (id in next) continue;
      if (isSensor(id) && !this.stats.dev) {
        // A failed statistics request is not a hardware change. Keep existing Flow bindings.
        if (this.getCapabilityValue(id) != null) await this.setCapabilityValue(id, null);
      } else if (id.startsWith('aux_level.') || isSensor(id)) {
        await this.removeCapability(id);
        this.sliders.delete(id);
      }
    }
    for (const [id, reading] of Object.entries(next)) {
      const { title, value } = reading;
      if (!this.hasCapability(id)) await this.addCapability(id);
      if (title && this.values[id]?.title !== title)
        await this.setCapabilityOptions(id, { title: { en: title } });
      if (id.startsWith('aux_level.') && !this.sliders.has(id)) {
        const n = Number(id.split('.')[1]);
        this.registerCapabilityListener(id, async (amount) => {
          await this.flow('dmx', { port: { id: String(n) }, level: amount });
        });
        this.sliders.add(id);
      }
      if (value !== this.getCapabilityValue(id)) await this.setCapabilityValue(id, value);
      const event = change(id, this.values[id]?.value, value);
      if (!initial && event) await this.trigger(event.id, readingLabel(id, title), event.value);
    }
    if (!initial && previous !== active(s))
      await this.trigger('file_changed', 'SHOWTime', active(s) || 'None');
    this.values = next;
    const dim = next.dim.value;
    if (typeof dim === 'number' && dim > 0 && dim !== this.lastLevel) {
      this.lastLevel = dim;
      await this.setStoreValue('lastLevel', dim);
    }
    await this.connection(true);
  }

  private async pickers() {
    const key = JSON.stringify(this.files);
    for (const type of ['scene', 'playlist']) {
      const id = 'show_' + type;
      const items = this.fileChoices(type);
      if (key !== this.pickerKey) {
        const values = [
          { id: 'none', title: { en: items.length ? 'Select file' : 'No files' } },
          ...items.map((item, i) => ({
            id: item.id,
            title: { en: i + 1 + '. ' + item.name.slice(0, 26) },
          })),
        ];
        await this.setCapabilityOptions(id, { values });
      }
      const selected = items.find((item) => item.id === active(this.status))?.id ?? 'none';
      if (this.getCapabilityValue(id) !== selected) await this.setCapabilityValue(id, selected);
    }
    this.pickerKey = key;
  }

  private fileChoices(type: string) {
    return this.files
      .filter(
        (f) => type === 'playing' || (type.includes('playlist') ? /\.pl$/i : /\.scn$/i).test(f),
      )
      .map((id) => ({ id, name: id }));
  }
  choices(id: string, query: string) {
    const options = id.endsWith('dmx')
      ? outputs(this.config).map((n) => ({ id: String(n), name: 'DMX ' + n }))
      : id === 'reading'
        ? Object.entries(this.values)
            .filter(([, r]) => typeof r.value === 'number')
            .map(([id, r]) => ({ id, name: readingLabel(id, r.title) }))
        : this.fileChoices(id);
    return options.filter((v) => v.name.toLowerCase().includes(query.toLowerCase()));
  }

  private async control(task: () => Promise<void>) {
    await this.queue(async () => {
      if (!this.online) throw Error('PixLite is offline.');
      try {
        await this.api.identity();
        this.config = await this.api.config();
        this.status = await this.api.status();
        if (this.status.mode === 'record') throw Error('Recording in progress.');
        await task();
      } finally {
        // Read back partial writes too. Never replay an uncertain command.
        try {
          await this.refresh(true);
        } catch {
          await this.connection(false);
        }
      }
      if (!this.online) throw Error('Unable to confirm the result. Check the controller.');
    });
  }

  private async light(v: State) {
    const commands = [];
    if (v.light_hue !== undefined || v.light_saturation !== undefined) {
      const p = this.status.params;
      const previous =
        p?.op === 'Color'
          ? p.color?.map((x: number) => (p.colorRes !== '16Bit' ? x * 257 : x))
          : [];
      commands.push(
        solid(
          v.light_hue ?? this.getCapabilityValue('light_hue') ?? 0,
          v.light_saturation ?? this.getCapabilityValue('light_saturation') ?? 1,
          this.config.pix.colorType,
          previous,
        ),
      );
    }
    // Off and dim only change intensity, even during Blank.
    if (v.onoff === false) commands.push(level(0));
    else if (v.dim !== undefined) commands.push(level(v.dim));
    else if (v.onoff === true) commands.push(level(this.lastLevel));
    await this.api.run(commands);
  }

  async flow(id: string, args: State) {
    if (id === 'online') return this.online === true;
    if (!this.online) throw Error('PixLite is offline.');
    switch (id) {
      case 'is_mode':
        return this.values.show_mode.value === args.mode;
      case 'playing':
        return active(this.status) === args.file.id;
      case 'fault':
        return this.status.status === 'Error' || !!this.status.state?.err;
      case 'has_dmx':
        return outputs(this.config).includes(Number(args.port.id));
      case 'reading': {
        const v = this.values[args.metric.id]?.value;
        if (typeof v !== 'number') throw Error('Reading unavailable.');
        return args.comparison === 'above' ? v > args.value : v < args.value;
      }
    }
    await this.control(async () => {
      if (id.startsWith('play_')) {
        this.files = await this.api.files();
        if (!this.fileChoices(id).some((f) => f.id === args.file.id))
          throw Error('File missing. Check the microSD card.');
        await this.api.run(
          playback(args.file.id, id.endsWith('_level') ? args.level / 100 : undefined),
        );
      } else if (id === 'dmx') {
        const n = Number(args.port.id);
        if (!outputs(this.config).includes(n)) throw Error('This port is no longer a DMX output.');
        await this.api.run([level(args.level / 100, 'Aux:' + n)]);
      } else {
        if (['previous', 'next'].includes(id) && !/\.pl$/i.test(active(this.status)))
          throw Error('Start a playlist first.');
        if (['pause', 'resume'].includes(id) && !active(this.status))
          throw Error('Start a scene or playlist first.');
        await this.api.run([actions[id]]);
      }
    });
    return true;
  }
  onUninit() {
    this.stopped = true;
    this.scan.abort();
    if (this.timer) this.homey.clearTimeout(this.timer);
  }
  onDeleted() {
    this.onUninit();
  }
}

export = Device;
