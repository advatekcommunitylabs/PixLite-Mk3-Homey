import { en, localize, localizeError, message, title as localizedTitle } from '../../lib/i18n';
import Homey from 'homey';
import { setTimeout as delay } from 'node:timers/promises';
import { colourCommand, controls, orders, whiteIds, whiteState } from '../../lib/white';
import { WidgetHealth } from '../../lib/widget-health';
import { SceneWheel } from '../../lib/scene-wheel';
import { discover } from '../../lib/discovery';
import {
  MissingCard,
  PixLite,
  State,
  actions,
  adminActions,
  active,
  auxLiveState,
  brightness,
  intensityState,
  flowBrightness,
  level,
  outputs,
} from '../../lib/pixlite';
import { Connection, AccessError, SessionLost } from '../../lib/transport';
import {
  change,
  isDetail,
  powerNote,
  outputWarning,
  isSensor,
  readings,
  readingLabel,
  displayTitle,
  Reading,
  showChoices,
  pickerChoices,
  pickerSelection,
  MinuteCounter,
} from '../../lib/readings';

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
  private wheel = new SceneWheel();
  private lastConfig = 0;
  private lastStats = 0;
  private lastRefresh = 0;
  private overruns = new MinuteCounter();
  private drops = new MinuteCounter();
  private lastFuse = new Map<string, string>();
  private detailed?: boolean;
  private auxVisible?: boolean;
  private health = new WidgetHealth();
  private warning?: string | null;
  private lastLevel?: number;
  private fadeUntil = 0;

  private online?: boolean;
  private offlinePolls = 0;
  private confirmLoss = false;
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

  private lightGroup?: string;

  whiteSettings() {
    if (this.config.pix?.colorType !== 'RGBWX') return;
    return {
      id: this.getId(),
      name: this.getName(),
      order: this.getStoreValue('white_order') ?? 'independent',
      online: !!this.online,
    };
  }

  async mapWhite(order: string) {
    try { return await this.mapWhiteSetting(order); }
    catch (error) { throw localizeError(this.homey, error); }
  }
  private async mapWhiteSetting(order: string) {
    if (!orders.includes(order)) throw Error(en('errors.select_a_valid_white_channel_mapping'));
    await this.control(async () => {
      if (!this.whiteSettings()) throw Error(en('errors.this_controller_no_longer_uses_rgbwx_pixels'));
      await this.setStoreValue('white_order', order);
    });
    return this.whiteSettings();
  }

  // Re-evaluate on a pixel type or mapping change, including already paired lights.
  private async syncLight(type: string, order: string) {
    const ids = controls(type, order);
    const key = ids.join(',');
    if (key === this.lightGroup) return;
    for (const id of whiteIds) {
      if (ids.includes(id)) {
        if (!this.hasCapability(id)) await this.addCapability(id);
      } else if (this.hasCapability(id)) await this.removeCapability(id);
    }
    this.registerMultipleCapabilityListener(
      ['onoff', 'dim', 'light_hue', 'light_saturation', ...ids],
      async (v) => this.control(() => this.light(v)),
      150,
    );
    this.lightGroup = key;
  }

  async onInit() {
    this.api = new PixLite(this.getStoreValue('connection'));
    this.lastLevel = this.getStoreValue('lastLevel') || undefined;
    this.fadeUntil = this.getStoreValue('fadeUntil') || 0;
    this.registerCapabilityListener('show_scene', (file) =>
      this.wheel.select(file, async (stillSelected) => {
        await this.flow(
          /\.pl$/i.test(file) ? 'play_playlist' : 'play_scene',
          { file: { id: file } },
          stillSelected,
        );
      }),
    );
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

  async onSettings(settings: Parameters<Homey.Device['onSettings']>[0]) {
    try { return await this.saveSettings(settings); }
    catch (error) { throw localizeError(this.homey, error); }
  }
  private async saveSettings({ changedKeys, newSettings }: Parameters<Homey.Device['onSettings']>[0]) {
    if (!changedKeys.includes('indicator_leds')) return;
    const enabled = newSettings.indicator_leds;
    if (typeof enabled !== 'boolean') throw Error(en('errors.choose_whether_to_enable_the_indicator_leds'));
    if (this.api.connection.user !== 'admin')
      throw Error(en('errors.use_repair_to_connect_as_administrator_to_change_the_indicator_leds'));
    // Homey commits the checkbox after this callback. Do not call setSettings here.
    await this.queue(async () => {
      if (!this.online) throw Error(en('errors.pixlite_is_offline'));
      await this.api.identity();
      if ((await this.api.status()).mode === 'record') throw Error(en('errors.recording_in_progress'));
      this.lastConfig = 0;
      await this.api.maintenance(enabled ? 'indicators_on' : 'indicators_off');
    });
    return localize(this.homey, enabled ? en('state.indicators_enabled') : en('state.indicators_disabled'));
  }

  // Hiding the fader must preserve its value, Insights history and Flow bindings.
  private async syncAuxControls(ids: string[], visible: boolean) {
    const button = 'button.aux_visibility';
    if (!ids.length) {
      if (this.hasCapability(button)) await this.removeCapability(button);
      this.auxVisible = undefined;
      return;
    }
    if (!this.hasCapability(button)) await this.addCapability(button);
    if (this.auxVisible === visible) return;
    await this.setCapabilityOptions(button, {
      maintenanceAction: true,
      title: localizedTitle(visible ? en('state.hide_dmx') : en('state.show_dmx')),
      desc: localizedTitle(en('state.aux_visibility_desc')),
    });
    // Homey replaces the complete options object, including the port-specific title.
    if (this.auxVisible !== undefined) {
      for (const id of ids) {
        await this.setCapabilityOptions(id, {
          title: localizedTitle(this.values[id].title ?? ''),
          uiComponent: visible ? 'slider' : null,
        });
      }
    }
    if (this.auxVisible === undefined) {
      this.registerCapabilityListener(button, () =>
        this.queue(async () => {
          const ports = this.getCapabilities().filter((id) => id.startsWith('aux_level.'));
          if (!ports.length) throw Error(en('errors.no_dmx_output_available'));
          const hidden = this.auxVisible === true;
          await this.setStoreValue('hide_aux', hidden);
          await this.syncAuxControls(ports, !hidden);
        }),
      );
    }
    this.auxVisible = visible;
  }

  private async setupMaintenance() {
    for (const action of adminActions) {
      const id = 'button.' + action;
      // LED changes use the saved switch in Advanced Settings. Retire legacy buttons.
      if (action !== 'identify' || this.api.connection.user !== 'admin') {
        if (this.hasCapability(id)) await this.removeCapability(id);
        continue;
      }
      if (!this.hasCapability(id)) await this.addCapability(id);
      const options = this.driver.manifest.capabilitiesOptions?.[id];
      if (options) await this.setCapabilityOptions(id, options);
      this.registerCapabilityListener(id, async () =>
        this.control(async () => {
          await this.api.maintenance(action);
        }),
      );
    }
  }

  // A failed action must not block the next command or another controller.
  private queue<T>(task: () => Promise<T>) {
    const job = this.tail.then(() => {
      if (this.stopped) throw Error(en('errors.device_removed'));
      return task();
    });
    this.tail = job.then(
      () => {},
      () => {},
    );
    return job.catch((error) => { throw localizeError(this.homey, error); });
  }
  private async trigger(id: string, source: string, value: string) {
    await this.homey.flow
      .getDeviceTriggerCard(id)
      .trigger(this, { source, value }, {})
      .catch(() => this.error(en('state.flow_failed', { id })));
  }
  private async connection(ok: boolean) {
    this.confirmLoss = false;
    if (ok) this.offlinePolls = 0;
    if (this.online === ok) return;
    const first = this.online === undefined;
    if (ok) await this.setAvailable();
    else
      await this.setUnavailable(
        localize(this.homey, this.needsRepair
          ? en('errors.repair_account')
          : en('errors.repair_network')),
      );
    // Only cache availability once Homey has accepted it.
    this.online = ok;
    if (!first) await this.trigger('connection_changed', en('state.controller'), ok ? en('state.online') : en('state.offline'));
  }
  async reconnect(c: Connection) {
    this.wheel.cancel();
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
        // Try the verified address first. Rediscover only after a failed recovery poll.
        if (this.online === false && this.offlinePolls > 0) {
          const c = this.api.connection;
          const hit = (await discover(this.scan.signal).catch(() => [])).find(
            (d) => d.mac === c.mac,
          );
          if (hit && hit.ip !== c.ip) {
            const candidate = new PixLite({ ...c, ip: hit.ip });
            try {
              await candidate.identity();
              if (this.stopped) throw Error(en('errors.device_removed'));
            } catch (error) {
              candidate.close();
              throw error;
            }
            this.api.close();
            this.api = candidate;
            await this.setStoreValue('connection', candidate.connection);
          }
        }
        await this.refreshReadings(this.online !== true);
      });
    } catch (error) {
      // Confirm a transient transport failure on the next poll, outside the command queue.
      if (this.online && !this.confirmLoss && error instanceof SessionLost) {
        this.confirmLoss = true;
        return;
      }
      if (error instanceof AccessError) this.needsRepair = true;
      if (this.online === false) this.offlinePolls++;
      if (!this.stopped) await this.connection(false);
    } finally {
      if (!this.stopped) {
        const normal = this.api.connection.https ? this.api.sampleSeconds * 1000 : 5000;
        const recovery = this.needsRepair ? 30000 : [3000, 10000][this.offlinePolls] ?? 30000;
        const next = this.online && !this.confirmLoss ? normal : recovery;
        this.timer = this.homey.setTimeout(() => this.poll(), next);
      }
    }
  }
  // Read the actual switch on connection and whenever PixLite reports a change.
  private async readConfig() {
    this.config = await this.api.config();
    const enabled = this.config.dev?.indsEn;
    if (typeof enabled === 'boolean' && this.getSetting('indicator_leds') !== enabled)
      await this.setSettings({ indicator_leds: enabled });
  }

  // A lost reply can follow a successful command. Retry only the readback.
  private async refreshReadings(force = false) {
    try {
      await this.refresh(force);
    } catch (error) {
      if (this.online === false || this.confirmLoss || !(error instanceof SessionLost)) throw error;
      await delay(1000, undefined, { signal: this.scan.signal });
      await this.refresh(true);
    }
  }

  private async refresh(force = false) {
    const now = Date.now();
    const reload = force || this.api.configChanged || now - this.lastConfig >= 60000;
    this.dev = await this.api.identity(!reload);
    // A socket reopened by identity() can invalidate the cached configuration.
    if (reload || this.api.configChanged) {
      if (this.dev.prodName && this.getSetting('model') !== this.dev.prodName)
        await this.setSettings({ model: this.dev.prodName });
      await this.readConfig();
      const note = localize(this.homey, powerNote(this.dev));
      if (this.getSetting('power_note') !== note) await this.setSettings({ power_note: note });
      this.lastConfig = now;
      this.lastStats = 0;
    }
    const s = await this.api.status();
    if (force || now - this.lastStats >= this.api.sampleSeconds * 1000) {
      this.stats = await this.api.statistics(this.config, !force).catch(() => ({}));
      this.lastStats = now;
    }
    // On connection, reflect the actual output before waiting for the SD card.
    // A capability update reports state to Homey without issuing a lighting command.
    if (force) {
      const dim = brightness(s, this.stats);
      if (dim !== null && !(now < this.fadeUntil && brightness(s, {}) !== null)) {
        if (this.getCapabilityValue('dim') !== dim) await this.setCapabilityValue('dim', dim);
        if (this.getCapabilityValue('onoff') !== (dim > 0))
          await this.setCapabilityValue('onoff', dim > 0);
      }
    }
    if (
      reload ||
      this.api.filesChanged ||
      this.fileError ||
      s.store?.length !== this.status.store?.length
    )
      await this.loadFiles(s);
    const type = this.config.pix.colorType;
    const mapping = this.getStoreValue('white_order');
    await this.syncLight(type, mapping);
    const capabilities = this.getCapabilities();
    const next = readings(this.dev, this.config, s, this.stats, capabilities);
    const warmth = this.hasCapability('light_temperature')
      ? (this.getCapabilityValue('light_temperature') ?? 0.5)
      : 0.5;
    for (const [id, value] of Object.entries(whiteState(s, type, mapping, warmth)))
      next[id] = { value };
    const programmed = brightness(s, {});
    if (this.fadeUntil && programmed === 0) await this.markFade(0);
    if (now < this.fadeUntil && programmed !== null) {
      // Keep Homey's Off target stable while the controller ramps down.
      next.onoff.value = false;
      next.dim.value = 0;
    }
    // History uses existing pixel samples, with no extra reads or duplicate tiles.
    if (this.online !== true) {
      this.overruns = new MinuteCounter();
      this.drops = new MinuteCounter();
    }
    const dim = next.dim.value;
    const history = {
      pixel_brightness: typeof dim === 'number' ? Math.round(dim * 100) : null,
      pixel_overruns: this.overruns.sample(next.frame_overruns?.value, this.lastStats),
      pixel_drops: this.drops.sample(next.frame_drops?.value, this.lastStats),
    };
    for (const [id, value] of Object.entries(history)) {
      if (!this.hasCapability(id)) {
        if (value === null) continue;
        await this.addCapability(id);
      }
      if (this.getCapabilityValue(id) !== value) await this.setCapabilityValue(id, value);
    }
    const previous = active(this.status);
    const initial = this.online !== true;
    this.status = s;
    await this.pickers();
    // Preserve logged capability IDs and Flow bindings across layout upgrades.
    for (const id of capabilities) {
      if (id in next) continue;
      if (id.startsWith('aux_level.') || isSensor(id)) {
        await this.removeCapability(id);
        this.sliders.delete(id);
      }
    }
    const showAux = this.getStoreValue('hide_aux') !== true;
    const detailed = this.getSetting('show_diagnostics') !== false;
    for (const [id, reading] of Object.entries(next)) {
      const { title, value } = reading;
      const added = !this.hasCapability(id);
      if (added) await this.addCapability(id);
      const detail = isDetail(id);
      if (
        (title && (added || this.values[id]?.title !== title)) ||
        (detail && (added || detailed !== this.detailed))
      )
        await this.setCapabilityOptions(id, {
          ...(title && { title: localizedTitle(displayTitle(id, title) ?? title) }),
          ...(id === 'measure_power' && { approximated: true, uiComponent: null }),
          ...(id.startsWith('aux_level.') && { uiComponent: showAux ? 'slider' : null }),
          ...(detail && { uiComponent: detailed ? 'sensor' : null }),
        });
      if (id.startsWith('aux_level.') && !this.sliders.has(id)) {
        const n = Number(id.split('.')[1]);
        this.registerCapabilityListener(id, async (amount) => {
          await this.flow('dmx', { port: { id: String(n) }, level: amount });
        });
        this.sliders.add(id);
      }
      const shown = typeof value === 'string' && (/^(show_(mode|health|storage)|port_fuse\.)/.test(id) || id === 'now_playing' && (!active(s) || s.state?.paus === true)) ? localize(this.homey, value) : value;
      if (shown !== this.getCapabilityValue(id)) await this.setCapabilityValue(id, shown);
      // Compare fuses across missing samples and reconnects, never against a fabricated healthy state.
      const fuse = id.startsWith('port_fuse.');
      const previousValue = fuse ? this.lastFuse.get(id) : this.values[id]?.value;
      const event = change(id, previousValue ?? null, value);
      if (fuse && typeof value === 'string') this.lastFuse.set(id, value);
      if ((!initial || fuse) && event)
        await this.trigger(event.id, readingLabel(id, title), event.value);
    }
    await this.syncAuxControls(
      Object.keys(next).filter((id) => id.startsWith('aux_level.')),
      showAux,
    );
    this.detailed = detailed;
    const warning = outputWarning(this.lastFuse, next.show_mode.value);
    if (warning !== this.warning) {
      await this.setWarning(warning ? localize(this.homey, warning) : warning);
      this.warning = warning;
    }
    if (!initial && previous !== active(s))
      await this.trigger('file_changed', 'SHOWTime', active(s) || en('state.none'));
    this.health.sample(initial ? {} : this.values, next, now);
    this.values = next;
    this.lastRefresh = Date.now();
    // Only remember stable programmed brightness. Live input belongs to the desk.
    await this.remember(programmed, now);
    await this.connection(true);
  }

  private async loadFiles(status: State) {
    const missingCard = en('state.insert_card');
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
      this.fileError = error instanceof MissingCard ? missingCard : en('state.load_content');
    }
  }

  private async pickers() {
    // Homey recentres the wheel on a value or options update. Keep live readings
    // flowing while the user scrolls, then publish the confirmed selection once.
    if (this.wheel.pending) return;
    const key = JSON.stringify([this.fileError, [...this.files].sort()]);
    for (const type of ['scene', 'playlist']) {
      const id = 'show_' + type;
      if (key !== this.pickerKey) {
        const items = type === 'scene' ? pickerChoices(this.files) : this.fileChoices(type);
        const prompt = items.some((item) => /\.scn$/i.test(item.id))
          ? en('state.choose_scene')
          : en('state.choose_playlist');
        const values = [
          {
            id: 'none',
            title: localizedTitle(this.fileError || (items.length ? prompt : (type === 'scene' ? en('state.no_scenes') : en('state.no_playlists')))),
          },
          ...items.map((item) => ({
            id: item.id,
            title: type === 'scene' && /\.pl$/i.test(item.id) ? localizedTitle(item.name) : { en: item.name },
          })),
        ];
        await this.setCapabilityOptions(id, { values });
      }
      const selected = pickerSelection(type, this.files, this.status);
      if (!this.wheel.pending && this.getCapabilityValue(id) !== selected)
        await this.setCapabilityValue(id, selected);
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
      ? outputs(this.dev, this.config).map((n) => ({ id: String(n), name: localize(this.homey, en('state.dmx_port', { port: n })) }))
      : id === 'reading'
        ? Object.entries(this.values)
            .filter(([, r]) => typeof r.value === 'number')
            .map(([id, r]) => ({ id, name: localize(this.homey, readingLabel(id, r.title)) }))
        : this.fileChoices(id);
    return options.filter(
      (v) =>
        v.name.toLowerCase().includes(query.toLowerCase()) ||
        v.id.toLowerCase().includes(query.toLowerCase()),
    );
  }

  private async control(task: () => Promise<void>) {
    await this.queue(async () => {
      if (!this.online) throw Error(en('errors.pixlite_is_offline'));
      try {
        this.dev = await this.api.identity();
        await this.readConfig();
        this.status = await this.api.status();
        if (this.status.mode === 'record') throw Error(en('errors.recording_in_progress'));
        await task();
      } finally {
        // Read back partial writes too. Never replay an uncertain command.
        try {
          // Keep status and statistics fresh without listing the SD card after every command.
          this.lastStats = 0;
          await this.refreshReadings();
        } catch {
          await this.connection(false);
        }
      }
      if (!this.online) throw Error(en('errors.unable_to_confirm_the_result_check_the_controller'));
    });
  }

  private async light(v: State) {
    if (
      v.onoff === false ||
      v.dim === 0 ||
      Object.keys(v).some((k) => k.startsWith('light_') || k === 'white_level')
    )
      this.wheel.cancel();
    const commands = [];
    const colour = colourCommand(
      v,
      this.status,
      this.config.pix.colorType,
      this.getStoreValue('white_order'),
      {
        light_hue: this.getCapabilityValue('light_hue'),
        light_saturation: this.getCapabilityValue('light_saturation'),
        light_temperature: this.hasCapability('light_temperature')
          ? this.getCapabilityValue('light_temperature')
          : null,
      },
      this.fade('colour_fade'),
    );
    if (colour) commands.push(colour);
    // Off and dim only change intensity, even during Blank.
    const off = v.onoff === false;
    const duration = off ? this.fade('off_fade') : 0;
    if (off) {
      await this.remember(brightness(this.status, {}));
      commands.push(level(0, 'Pix', duration));
    } else if (v.dim !== undefined) commands.push(level(v.dim));
    else if (v.onoff === true) commands.push(level(this.restoreLevel()));
    if (commands.length) await this.api.run(commands);
    if (off || v.dim !== undefined || v.onoff === true) {
      await this.markFade(duration);
    }
  }

  async flow(id: string, args: State, stillSelected?: () => boolean) {
    try { return await this.runFlow(id, args, stillSelected); }
    catch (error) { throw localizeError(this.homey, error); }
  }
  private async runFlow(id: string, args: State, stillSelected?: () => boolean) {
    if (id === 'online') return this.online === true;
    if (!this.online) throw Error(en('errors.pixlite_is_offline'));
    switch (id) {
      case 'is_mode':
        return this.values.show_mode.value === args.mode;
      case 'playing':
        return !this.status.state?.err && active(this.status) === args.file.id;
      case 'fault':
        return this.status.status === 'Error' || !!this.status.state?.err;
      case 'has_dmx':
        return outputs(this.dev, this.config).includes(Number(args.port?.id));
      case 'reading': {
        const v = this.values[args.metric.id]?.value;
        if (typeof v !== 'number') throw Error(en('errors.reading_unavailable'));
        return args.comparison === 'above' ? v > args.value : v < args.value;
      }
    }
    if (
      !stillSelected &&
      (id.startsWith('play_') ||
        [
          'live',
          'blank',
          'freeze',
          'next',
          'previous',
          'pause',
          'resume',
          'white_brightness',
        ].includes(id))
    )
      this.wheel.cancel();
    await this.control(async () => {
      if (id.startsWith('play_')) {
        if (stillSelected && !stillSelected()) return;
        await this.loadFiles(this.status);
        if (stillSelected && !stillSelected()) return;
        if (this.fileError) throw Error(this.fileError);
        if (!this.fileChoices(id).some((f) => f.id === args.file.id))
          throw Error(en('errors.file_missing_check_the_microsd_card'));
        await this.api.recall(args.file.id, this.status, {
          fadeMs: this.fade('content_fade'),
          restore: this.restoreLevel(),
          override: this.getSetting('override_blackout') === true,
          amount: id.endsWith('_level') ? flowBrightness(args.level) : undefined,
          fadingOff: Date.now() < this.fadeUntil,
        });
        await this.markFade(0);
      } else if (id === 'white_brightness') {
        await this.light({ white_level: args.level });
      } else if (id === 'dmx' || id === 'yield_dmx') {
        const n = Number(args.port?.id);
        if (!outputs(this.dev, this.config).includes(n))
          throw Error(en('errors.this_port_is_no_longer_a_dmx_output'));
        if (id === 'yield_dmx') await this.api.yieldDmx(n);
        else await this.api.run([level(flowBrightness(args.level), 'Aux:' + n)]);
      } else {
        if (['previous', 'next'].includes(id) && !/\.pl$/i.test(active(this.status)))
          throw Error(en('errors.start_a_playlist_first'));
        if (['pause', 'resume'].includes(id) && !active(this.status))
          throw Error(en('errors.start_a_scene_or_playlist_first'));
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
  // Dashboards read the same cache as Homey. Opening a widget creates no controller socket.
  widgetState() {
    const connected = !!this.online && !this.stopped && Date.now() - this.lastRefresh < 15000;
    const base = { name: this.getName(), model: this.dev.prodName || this.getSetting('model') };
    if (!connected) return { ...base, online: false };
    const auxLive: Record<string, string> = {};
    const values: Record<string, Reading['value']> = {};
    for (const [id, reading] of Object.entries(this.values)) {
      if (id.startsWith('aux_level.') && !this.auxVisible) continue;
      if (reading.value != null) values[id] = reading.value;
    }
    for (const port of outputs(this.dev, this.config)) {
      const id = 'aux_level.' + port;
      if (typeof values[id] !== 'number') continue;
      const mode = auxLiveState(this.config, this.status, this.stats, port);
      if (mode) auxLive[id] = mode;
    }
    for (const id of ['pixel_overruns', 'pixel_drops']) {
      if (this.hasCapability(id)) values[id] = this.getCapabilityValue(id);
    }
    const health = this.health.summary(values, Date.now());
    const intensitySource = intensityState(this.status, this.stats)?.source;
    const presentation = {
      values: Object.fromEntries(Object.entries(values).filter(([id, value]) => typeof value === 'string' && /^(show_(mode|health|storage)|port_fuse\.)/.test(id)).map(([id, value]) => [id, message(value as string)])),
      fileError: message(this.fileError),
      intensitySource: message(intensitySource),
      healthLabel: message(health.label),
      issues: health.issues.map(message),
    };
    return {
      ...base,
      online: true,
      scenes: this.fileChoices('scene'),
      playlists: this.fileChoices('playlist'),
      active: active(this.status),
      // A playlist is selected even while the controller reports a scene within it.
      item:
        /\.pl$/i.test(active(this.status)) && !this.status.state?.err
          ? this.status.state?.file
          : undefined,
      paused: this.status.state?.paus === true,
      fileError: this.fileError,
      intensitySource,
      health,
      presentation,
      auxLive,
      values,
    };
  }

  async widgetControl(action: string, value: unknown) {
    try { return await this.runWidgetControl(action, value); }
    catch (error) { throw localizeError(this.homey, error); }
  }
  private async runWidgetControl(action: string, value: unknown) {
    if (action === 'power' && typeof value === 'boolean') {
      await this.control(() => this.light({ onoff: value }));
    } else if (
      (action === 'white_level' || action === 'light_temperature') &&
      this.hasCapability(action) &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 100
    ) {
      await this.control(() =>
        this.light({ [action]: action === 'white_level' ? value : value / 100 }),
      );
    } else if (
      action === 'dim' &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 100
    ) {
      await this.control(() => this.light(value ? { dim: value / 100 } : { onoff: false }));
    } else if (
      typeof action === 'string' &&
      /^aux_level\.[1-9]\d*$/.test(action) &&
      this.auxVisible &&
      typeof this.values[action]?.value === 'number' &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= 100
    ) {
      // The same command as the native slider, including a fresh port mode check.
      await this.flow('dmx', { port: { id: action.split('.')[1] }, level: value });
    } else if (action === 'yield_dmx' && typeof value === 'number' && Number.isSafeInteger(value)) {
      // Recheck after queueing in case the installer changed the port since the last widget poll.
      await this.control(async () => {
        if (
          !this.auxVisible ||
          !outputs(this.dev, this.config).includes(value) ||
          typeof this.values['aux_level.' + value]?.value !== 'number' ||
          !auxLiveState(this.config, this.status, this.stats, value)
        )
          throw Error(en('errors.check_the_dmx_output_and_its_live_brightness_source'));
        await this.api.yieldDmx(value);
      });
    } else if (action === 'play' && typeof value === 'string' && this.files.includes(value)) {
      await this.flow(/\.pl$/i.test(value) ? 'play_playlist' : 'play_scene', {
        file: { id: value },
      });
    } else if (['previous', 'next', 'pause', 'resume'].includes(action)) {
      await this.flow(action, {});
    } else {
      throw Error(en('errors.choose_an_available_show_or_control'));
    }
  }

  onUninit() {
    this.wheel.cancel();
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
