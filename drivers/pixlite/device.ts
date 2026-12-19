import Homey from 'homey';
import { discover } from '../../lib/discovery';
import {
  MissingCard,
  PixLite,
  State,
  actions,
  active,
  brightness,
  level,
  outputs,
  solid,
} from '../../lib/pixlite';
import { Connection, AccessError } from '../../lib/transport';
import {
  change,
  isSensor,
  readings,
  readingLabel,
  Reading,
  showChoices,
  pickerChoices,
} from '../../lib/readings';

const maintenance = {
  identify: [
    'Identify PixLite',
    'Flash the status LED for 10 seconds. This ends Identify on other PixLites on the same subnet.',
  ],
  indicators_on: [
    'Turn on indicator LEDs',
    'Show the status and Ethernet link LEDs until restart or configuration reload.',
  ],
  indicators_off: [
    'Turn off indicator LEDs',
    'Hide the status and Ethernet link LEDs until restart or configuration reload.',
  ],
} as const;

class Device extends Homey.Device {
  private api!: PixLite;
  private dev: State = {};
  private config: State = {};
  private status: State = {};
  private stats: State = {};
  private values: Record<string, Reading> = {};
  private files: string[] = [];
  private fileError = '';
  private pickerKey?: string;
  private lastConfig = 0;
  private lastStats = 0;
  private lastFuse = new Map<string, string>();
  private lastLevel?: number;
  private fadeUntil = 0;

  private online?: boolean;
  private stopped = false;
  private needsRepair = false;
  private timer?: NodeJS.Timeout;
  private tail = Promise.resolve();
  private scan = new AbortController();
  private sliders = new Set<string>();

  private fade(id: 'content_fade' | 'off_fade' | 'colour_fade') {
    const seconds = this.getSetting(id) ?? (id === 'off_fade' ? 2 : 1);
    return Math.round(seconds * 1000);
  }

  private restoreLevel() {
    return this.lastLevel ?? (this.getSetting('default_brightness') ?? 100) / 100;
  }

  private async remember(value: number | null, sampledAt = Date.now()) {
    if (value && value !== this.lastLevel && sampledAt >= this.fadeUntil) {
      await this.setStoreValue('lastLevel', value);
      this.lastLevel = value;
    }
  }

  private async markFade(duration: number) {
    // Firmware can still report the previous sample after a fade ends. Allow two status ticks.
    const until = duration ? Date.now() + duration + 2000 : 0;
    if (this.fadeUntil === until) return;
    this.fadeUntil = until;
    await this.setStoreValue('fadeUntil', until);
  }

  async onInit() {
    this.api = new PixLite(this.getStoreValue('connection'));
    this.lastLevel = this.getStoreValue('lastLevel') || undefined;
    this.fadeUntil = this.getStoreValue('fadeUntil') || 0;
    this.registerMultipleCapabilityListener(
      ['onoff', 'dim', 'light_hue', 'light_saturation'],
      async (v) => this.control(() => this.light(v)),
      150,
    );
    this.registerCapabilityListener('show_scene', async (file) => {
      if (file === 'none') return;
      await this.flow(/\.pl$/i.test(file) ? 'play_playlist' : 'play_scene', { file: { id: file } });
    });
    // Keep existing playlist bindings working without a second visible picker.
    this.registerCapabilityListener('show_playlist', async (file) => {
      if (file !== 'none') await this.flow('play_playlist', { file: { id: file } });
    });
    for (const mode of ['live', 'blank', 'freeze'])
      this.registerCapabilityListener('button.' + mode, async () => {
        await this.flow(mode, {});
      });
    await this.setupMaintenance();
    await this.poll();
  }

  private async setupMaintenance() {
    for (const action of Object.keys(maintenance) as (keyof typeof maintenance)[]) {
      const id = 'button.' + action;
      if (this.api.connection.user !== 'admin') {
        if (this.hasCapability(id)) await this.removeCapability(id);
        continue;
      }
      if (!this.hasCapability(id)) await this.addCapability(id);
      const [title, desc] = maintenance[action];
      await this.setCapabilityOptions(id, {
        maintenanceAction: true,
        title: { en: title },
        desc: { en: desc },
      });
      this.registerCapabilityListener(id, async () =>
        this.control(() => this.api.maintenance(action)),
      );
    }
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
      this.api.close();
      this.api = new PixLite(c);
      await this.setupMaintenance();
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
            try {
              await candidate.identity();
              if (this.stopped) throw Error('Device removed.');
            } catch (error) {
              candidate.close();
              throw error;
            }
            this.api.close();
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
        this.timer = this.homey.setTimeout(
          () => this.poll(),
          this.online ? (this.api.connection.https ? this.api.sampleSeconds * 1000 : 5000) : 30000,
        );
    }
  }
  private async refresh(force = false) {
    const now = Date.now();
    const reload = force || now - this.lastConfig >= 60000;
    this.dev = await this.api.identity(!reload);
    if (reload) {
      if (this.dev.prodName && this.getSetting('model') !== this.dev.prodName)
        await this.setSettings({ model: this.dev.prodName });
      this.config = await this.api.config();
      this.lastConfig = now;
      this.lastStats = 0;
    }
    const s = await this.api.status();
    if (
      reload ||
      this.api.filesChanged ||
      this.fileError ||
      s.store?.length !== this.status.store?.length
    )
      await this.loadFiles(s);
    if (force || now - this.lastStats >= this.api.sampleSeconds * 1000) {
      this.stats = await this.api.statistics(this.config, true).catch(() => ({}));
      this.lastStats = now;
    }
    const capabilities = this.getCapabilities();
    const next = readings(this.dev, this.config, s, this.stats, capabilities);
    const programmed = brightness(s, {});
    if (this.fadeUntil && programmed === 0) await this.markFade(0);
    if (now < this.fadeUntil && programmed !== null) {
      // Keep Homey's Off target stable while the controller ramps down.
      next.onoff.value = false;
      next.dim.value = 0;
    }
    const previous = active(this.status);
    const initial = this.online !== true;
    this.status = s;
    await this.pickers();
    // Homey appends capabilities. Move only custom diagnostics, leaving Insights and fuse IDs in place.
    const diagnostics = (id: string) =>
      /^(show_health|show_signal|show_storage|frame_drops|frame_overruns)(\.|$)/.test(id);
    const order = Object.keys(next).filter((id) => isSensor(id) || diagnostics(id));
    const current = capabilities.filter((id) => order.includes(id));
    const firstMoved = current.findIndex((id, i) => diagnostics(id) && order[i] !== id);
    const move = new Set(
      this.stats.dev && firstMoved >= 0 ? current.slice(firstMoved).filter(diagnostics) : [],
    );
    for (const id of capabilities) {
      if (move.has(id)) {
        await this.removeCapability(id);
        continue;
      }
      if (id in next) continue;
      if (id.startsWith('aux_level.') || isSensor(id)) {
        await this.removeCapability(id);
        this.sliders.delete(id);
      }
    }
    for (const [id, reading] of Object.entries(next)) {
      const { title, value } = reading;
      if (!this.hasCapability(id)) await this.addCapability(id);
      if (title && (this.values[id]?.title !== title || move.has(id)))
        await this.setCapabilityOptions(id, { title: { en: title } });
      if (id.startsWith('aux_level.') && !this.sliders.has(id)) {
        const n = Number(id.split('.')[1]);
        this.registerCapabilityListener(id, async (amount) => {
          await this.flow('dmx', { port: { id: String(n) }, level: amount });
        });
        this.sliders.add(id);
      }
      if (value !== this.getCapabilityValue(id)) await this.setCapabilityValue(id, value);
      // Compare fuses across missing samples and reconnects, never against a fabricated healthy state.
      const fuse = id.startsWith('port_fuse.');
      const previousValue = fuse ? this.lastFuse.get(id) : this.values[id]?.value;
      const event = change(id, previousValue ?? null, value);
      if (fuse && typeof value === 'string') this.lastFuse.set(id, value);
      if ((!initial || fuse) && event)
        await this.trigger(event.id, readingLabel(id, title), event.value);
    }
    if (!initial && previous !== active(s))
      await this.trigger('file_changed', 'SHOWTime', active(s) || 'None');
    this.values = next;
    // Only remember stable programmed brightness. Live input belongs to the desk.
    await this.remember(programmed, now);
    await this.connection(true);
  }

  private async loadFiles(status: State) {
    const missingCard = 'Insert microSD card in PixLite';
    if (status.store?.length === 0) {
      this.files = [];
      this.fileError = missingCard;
      return;
    }
    try {
      this.files = await this.api.files();
      this.fileError = '';
    } catch (error) {
      this.files = [];
      this.fileError = error instanceof MissingCard ? missingCard : 'Unable to load content';
    }
  }

  private async pickers() {
    const key = JSON.stringify([this.fileError, this.files]);
    for (const type of ['scene', 'playlist']) {
      const id = 'show_' + type;
      if (key !== this.pickerKey) {
        const items = type === 'scene' ? pickerChoices(this.files) : this.fileChoices(type);
        const prompt = items.some((item) => /\.scn$/i.test(item.id))
          ? 'Choose scene'
          : 'Choose playlist';
        const values = [
          {
            id: 'none',
            title: {
              en: this.fileError || (items.length ? prompt : 'No saved ' + type + 's'),
            },
          },
          ...items.map((item) => ({
            id: item.id,
            title: { en: item.name },
          })),
        ];
        await this.setCapabilityOptions(id, { values });
      }
      const file = active(this.status);
      const selected =
        (type === 'scene' ? /\.scn$/i : /\.pl$/i).test(file) && this.files.includes(file)
          ? file
          : 'none';
      if (this.getCapabilityValue(id) !== selected) await this.setCapabilityValue(id, selected);
    }
    this.pickerKey = key;
  }

  private fileChoices(type: string) {
    return showChoices(
      this.files.filter(
        (f) => type === 'playing' || (type.includes('playlist') ? /\.pl$/i : /\.scn$/i).test(f),
      ),
    );
  }
  choices(id: string, query: string) {
    const options = id.endsWith('dmx')
      ? outputs(this.dev, this.config).map((n) => ({ id: String(n), name: 'DMX ' + n }))
      : id === 'reading'
        ? Object.entries(this.values)
            .filter(([, r]) => typeof r.value === 'number')
            .map(([id, r]) => ({ id, name: readingLabel(id, r.title) }))
        : this.fileChoices(id);
    return options.filter(
      (v) =>
        v.name.toLowerCase().includes(query.toLowerCase()) ||
        v.id.toLowerCase().includes(query.toLowerCase()),
    );
  }

  private async control(task: () => Promise<void>) {
    await this.queue(async () => {
      if (!this.online) throw Error('PixLite is offline.');
      try {
        this.dev = await this.api.identity();
        this.config = await this.api.config();
        this.status = await this.api.status();
        if (this.status.mode === 'record') throw Error('Recording in progress.');
        await task();
      } finally {
        // Read back partial writes too. Never replay an uncertain command.
        try {
          // Keep status and statistics fresh without listing the SD card after every command.
          this.lastStats = 0;
          await this.refresh();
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
          this.fade('colour_fade'),
        ),
      );
    }
    // Off and dim only change intensity, even during Blank.
    const off = v.onoff === false;
    const duration = off ? this.fade('off_fade') : 0;
    if (off) {
      await this.remember(brightness(this.status, {}));
      commands.push(level(0, 'Pix', duration));
    } else if (v.dim !== undefined) commands.push(level(v.dim));
    else if (v.onoff === true) commands.push(level(this.restoreLevel()));
    await this.api.run(commands);
    if (off || v.dim !== undefined || v.onoff === true) {
      await this.markFade(duration);
    }
  }

  async flow(id: string, args: State) {
    if (id === 'online') return this.online === true;
    if (!this.online) throw Error('PixLite is offline.');
    switch (id) {
      case 'is_mode':
        return this.values.show_mode.value === args.mode;
      case 'playing':
        return !this.status.state?.err && active(this.status) === args.file.id;
      case 'fault':
        return this.status.status === 'Error' || !!this.status.state?.err;
      case 'has_dmx':
        return outputs(this.dev, this.config).includes(Number(args.port.id));
      case 'reading': {
        const v = this.values[args.metric.id]?.value;
        if (typeof v !== 'number') throw Error('Reading unavailable.');
        return args.comparison === 'above' ? v > args.value : v < args.value;
      }
    }
    await this.control(async () => {
      if (id.startsWith('play_')) {
        await this.loadFiles(this.status);
        if (this.fileError) throw Error(this.fileError);
        if (!this.fileChoices(id).some((f) => f.id === args.file.id))
          throw Error('File missing. Check the microSD card.');
        await this.api.recall(args.file.id, this.status, {
          fadeMs: this.fade('content_fade'),
          restore: this.restoreLevel(),
          override: this.getSetting('override_blackout') === true,
          amount: id.endsWith('_level') ? args.level / 100 : undefined,
          fadingOff: Date.now() < this.fadeUntil,
        });
        await this.markFade(0);
      } else if (id === 'dmx') {
        const n = Number(args.port.id);
        if (!outputs(this.dev, this.config).includes(n))
          throw Error('This port is no longer a DMX output.');
        await this.api.run([level(args.level / 100, 'Aux:' + n)]);
      } else {
        if (['previous', 'next'].includes(id) && !/\.pl$/i.test(active(this.status)))
          throw Error('Start a playlist first.');
        if (['pause', 'resume'].includes(id) && !active(this.status))
          throw Error('Start a scene or playlist first.');
        const command = actions[id];
        if (id === 'next' || id === 'previous') {
          await this.api.run([
            { ...command, params: { ...command.params, fadeMs: this.fade('content_fade') } },
          ]);
        } else await this.api.run([command]);
      }
    });
    return true;
  }
  onUninit() {
    this.stopped = true;
    this.scan.abort();
    this.api?.close();
    if (this.timer) this.homey.clearTimeout(this.timer);
  }
  onDeleted() {
    this.onUninit();
  }
}

export = Device;
