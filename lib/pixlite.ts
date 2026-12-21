import { isIPv4 } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import { MK3 } from './discovery';
import { Connection, exchange, AccessError, SecureSession } from './transport';

export type Command = { req: string; params: Record<string, unknown> };
export type State = Record<string, any>;

// Firmware can report a short model code or the full product name.
export function modelCode(dev: State) {
  if (typeof dev.prodName !== 'string') return;
  return /^(?:PixLite\s+)?([A-Z0-9-]+)(?:\s+Mk3)?$/i.exec(dev.prodName.trim())?.[1].toUpperCase();
}

export function isA4S(dev: State) {
  return modelCode(dev) === 'A4-S';
}

// outInt lists every port, including disabled ports and DMX inputs.
export function outputs(dev: State, config: State): number[] {
  const modes = config.auxPort?.mode;
  if (!Number.isInteger(dev.auxPorts) || dev.auxPorts <= 0 || !Array.isArray(modes)) return [];
  return modes.slice(0, dev.auxPorts).flatMap((mode, i) => (mode === 'DMX512Out' ? [i + 1] : []));
}

// A configured source can be silent. Lo waits for it while using the programmed level.
export function auxLiveState(config: State, status: State, stats: State, port: number) {
  const source = config.auxPort?.liveIntSrc?.[port - 1];
  if (
    config.auxPort?.mode?.[port - 1] !== 'DMX512Out' ||
    typeof source !== 'string' ||
    !/^(Art-Net|sACN|Aux(?::[1-9][0-9]*)?)$/.test(source)
  )
    return;
  const priority = status.outInt?.find((v: State) => v.out === 'Aux:' + port)?.progPri;
  const available = stats.auxData?.liveIntAv?.[port - 1];
  if (priority === 'Hi') return available === false ? 'manualSilent' : 'manual';
  if (priority === 'Lo' && typeof available === 'boolean') return available ? 'live' : 'waiting';
}

export const modes = {
  live: 'Live Data',
  playback: 'Playback',
  testData: 'Test',
  record: 'Recording',
};
export const actions: Record<string, Command> = {
  live: { req: 'modeLive', params: { fadeMs: 0 } },
  blank: { req: 'modePlayback', params: { op: 'Blank', durMs: 0, fadeMs: 0 } },
  freeze: { req: 'modePlayback', params: { op: 'Freeze', durMs: 0, fadeMs: 0 } },
  pause: { req: 'playbackCtrl', params: { op: 'Paus' } },
  resume: { req: 'playbackCtrl', params: { op: 'Play' } },
  next: { req: 'playbackCtrl', params: { op: 'Nxt' } },
  previous: { req: 'playbackCtrl', params: { op: 'Prv' } },
  yield_live: { req: 'progInt', params: { item: [{ out: 'Pix', op: 'Lo' }] } },
};

// The Flow editor sets the initial value. A missing tag must never turn lights on or off.
export function flowBrightness(percent: unknown) {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100)
    throw Error('Choose a brightness from 0 to 100%.');
  return percent / 100;
}

export function level(
  value: number,
  out = 'Pix',
  durMs = 0,
  op: 'Set' | 'HiSet' = 'HiSet',
): Command {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw Error('Choose a brightness from 0 to 100%.');
  return {
    req: 'progInt',
    params: { item: [{ out, op, fc: Math.round(value * 255), durMs }] },
  };
}

export function intensityState(s: State, stats: State, out = 'Pix') {
  const target = s.outInt?.find((t: State) => t.out === out);
  const live =
    out === 'Pix' ? stats.pixData?.liveIntAv : stats.auxData?.liveIntAv?.[Number(out.slice(4)) - 1];
  if (
    !Array.isArray(target?.fc) ||
    (target.progPri !== 'Hi' && (target.progPri !== 'Lo' || typeof live !== 'boolean'))
  )
    return null;
  const useLive = target.progPri === 'Lo' && live;
  const fc = target.fc[useLive ? 0 : 1];
  if (!Number.isInteger(fc) || fc < 0 || fc > 255) return null;
  return { dim: fc / 255, source: useLive ? 'Live input' : 'Programmed' };
}

export function brightness(s: State, stats: State, out = 'Pix') {
  return intensityState(s, stats, out)?.dim ?? null;
}

export function filename(file: string) {
  return (
    typeof file === 'string' &&
    /^[^\\/:*?"<>|\x00-\x1f]+\.(scn|pl)$/i.test(file) &&
    Buffer.byteLength(file) <= 63
  );
}
export function playbackError(s?: State) {
  if (!s?.state?.err) return;
  const { file, err } = s.state;
  if (err.code === 16 && filename(file) && /\.scn$/i.test(file))
    return 'Missing scene (' + file + ')';
  return 'Playback error. Check the selected file.';
}
export function active(s: State): string {
  // state.file is the playlist item, not the selected playlist.
  return s.mode === 'playback' && s.params?.op === 'File' ? s.params.file : '';
}
export function playback(file: string, amount?: number, fadeMs = 0): Command[] {
  if (!filename(file)) throw Error('Choose a stored scene or playlist.');
  const play = { req: 'modePlayback', params: { op: 'File', file, cnt: 0, fadeMs } };
  if (amount === undefined) return [play];
  // Mute before starting at zero to avoid showing a frame at the previous level.
  return amount === 0 ? [level(0), play] : [play, level(amount)];
}

export function solid(
  h: number,
  s: number,
  type: string,
  previous: number[] = [],
  fadeMs = 0,
): Command {
  if (
    !['RGB', 'RGBW', 'RGBWX'].includes(type) ||
    ![h, s].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
  )
    throw Error('Unsupported colour configuration.');
  const color = [5, 3, 1].map((n) => {
    const k = (n + 6 * h) % 6;
    return Math.round(65535 * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
  });
  for (let i = 3; i < type.length; i++) color.push(previous[i] ?? 0);
  return {
    req: 'modePlayback',
    params: { op: 'Color', color, colorRes: '16Bit', durMs: 0, fadeMs },
  };
}

export function validateVersion(v: State, c: Connection) {
  if (
    v?.prodFamily !== MK3 ||
    typeof v.fwVer !== 'string' ||
    !/^\d+\.\d+\.\d+/.test(v.fwVer) ||
    Number(v.fwVer.split('.')[0]) < 4 ||
    !Array.isArray(v.apiVer) ||
    !v.apiVer.some((a: State) => a.maj === 'v1' && a.min?.[0] <= 10 && a.min?.[1] >= 10)
  )
    throw Error('Requires PixLite Mk3 firmware 4.0.0 or later with API v1.10.');
  if (
    !c.https &&
    (v.authReqd !== false || (v.operUser?.en && v.operUser.authReqd !== false) || c.auth)
  )
    throw new AccessError('This PixLite requires HTTPS. Repair the connection.');
  if (c.user === 'oper' && !v.operUser?.en)
    throw new AccessError('Operator access is disabled. Check User Management.');
  if ((c.user === 'oper' ? v.operUser.authReqd : v.authReqd) && !c.auth)
    throw new AccessError('A password is required.');
}

export const adminActions = ['indicators_off', 'indicators_on', 'identify'] as const;

export class MissingCard extends Error {}

// Match the E16-S System page. Never copy dev.user or send static addresses on DHCP.
function systemLedChange(config: State, indsEn: boolean) {
  const { nickname, usrTags } = config.dev;
  const { ipMode, staticIpAddr, staticNetmask, staticGateway } = config.net ?? {};
  if (
    typeof nickname !== 'string' ||
    !Array.isArray(usrTags) ||
    !['Static', 'DHCP/AutoIP'].includes(ipMode) ||
    (ipMode === 'Static' && ![staticIpAddr, staticNetmask, staticGateway].every(isIPv4))
  )
    throw Error('Cannot verify PixLite System settings. Check the controller before saving.');
  return {
    net: ipMode === 'Static' ? { ipMode, staticIpAddr, staticNetmask, staticGateway } : { ipMode },
    dev: { nickname, indsEn, usrTags },
  };
}

export class PixLite {
  private id = 0;
  private dev: State = {};
  private session?: SecureSession;
  private subscribed?: string[];
  constructor(
    public connection: Connection,
    private send?: typeof exchange,
  ) {
    if (connection.https && !send) this.session = new SecureSession();
  }

  close() {
    this.session?.close();
  }

  get configChanged() {
    return this.session?.configChanged;
  }
  get filesChanged() {
    return this.session?.filesChanged;
  }

  async request(req: string, params: object) {
    // Keep the JSON field order used by the controller.
    const id = ++this.id;
    const body = { req, id, params };
    const reply = this.session
      ? await this.session.request(body)
      : await (this.send ?? exchange)(this.connection, body);
    if (reply?.resp === req && reply.id === undefined && reply.err?.code === 10)
      throw new AccessError('Check the operating mode and account permissions.');
    if (reply?.resp !== req || reply.id !== id) throw Error('Unexpected PixLite reply.');
    if (reply.err?.code === 10 && req === 'constantRead')
      throw new AccessError('Check PixLite permissions.');
    if ('err' in reply) {
      const code = Number(reply.err?.code);
      if (code === 14) throw new MissingCard('No memory card');
      const hint: Record<number, string> = {
        7: 'The controller is busy. Try again when the current operation finishes.',
        10: 'Check the operating mode and account permissions.',
        16: 'File not found. Check the filename on the microSD card.',
      };
      throw Error(
        (hint[code] ?? 'The controller declined the request. Check its status.') +
          ' (code ' +
          code +
          ')',
      );
    }
    return reply.result;
  }
  async identity(reuse = false) {
    if (reuse && this.session?.connected && this.dev.macAddr === this.connection.mac)
      return this.dev;
    if (!this.session?.connected) {
      this.subscribed = undefined;
      const response = await (this.send ?? exchange)(this.connection);
      if (response?.resp !== 'version' || response.err)
        throw Error('No PixLite version information.');
      validateVersion(response.result, this.connection);
      await this.session?.open(this.connection);
    }
    const dev = (await this.request('constantRead', { path: ['dev'] }))?.constant?.dev;
    if (typeof dev?.macAddr !== 'string' || dev.macAddr.toUpperCase() !== this.connection.mac)
      throw Error('Controller identity changed. Check the MAC address.');
    this.dev = dev;
    return dev;
  }
  async config(pairing = false) {
    const result = await this.request('configRead', {
      path: [
        'pix.colorType',
        'dev.indsEn',
        ...(pairing ? ['dev.nickname'] : []),
        ...(this.dev.auxPorts > 0 ? ['auxPort.mode', 'auxPort.liveIntSrc'] : []),
      ],
    });
    if (!result?.config?.pix) throw Error('Missing PixLite configuration.');
    return result.config;
  }
  async maintenance(action: (typeof adminActions)[number]) {
    if (this.connection.user !== 'admin') throw Error('Administrator access is required.');
    if (action === 'identify') {
      const result = await this.request('identify', { duration: 10 });
      if (!(result?.status?.identify > 0)) throw Error('Identify could not be confirmed.');
      return;
    }
    const e16 = modelCode(this.dev) === 'E16-S';
    const path = e16
      ? ['net', 'dev.nickname', 'dev.indsEn', 'dev.usrTags']
      : ['dev.indsEn', 'dev.nickname'];
    const read = async () => {
      const result = await this.request('configRead', { path });
      const enabled = result?.config?.dev?.indsEn;
      if (typeof enabled !== 'boolean' || typeof result.saved !== 'boolean')
        throw Error('Cannot verify the indicator setting. Check PixLite.');
      return { enabled, saved: result.saved, config: result.config };
    };
    const current = await read();
    // PixLite saves the entire running configuration, even for a one-field change.
    if (!current.saved)
      throw Error('PixLite has unsaved changes. Save or discard them in PixLite first.');
    const enabled = action === 'indicators_on';
    if (current.enabled === enabled) return;
    const config = e16 ? systemLedChange(current.config, enabled) : { dev: { indsEn: enabled } };
    if (e16) {
      if ((await this.status()).mode === 'record') throw Error('Recording in progress.');
      // Refuse to overwrite edits from another client between the reads.
      if (!isDeepStrictEqual(current, await read()))
        throw Error('PixLite settings changed. Check them before saving.');
    }
    await this.request('configChange', {
      action: 'save',
      config,
    }).catch((error) => {
      if (/closed|timed out|did not respond|unavailable/i.test(error.message))
        throw Error('Connection lost during save. Check the PixLite settings before trying again.');
      throw error;
    });
    // Allow time for a delayed saved flag. Never repeat a write.
    for (const delay of [0, 150, 350]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const confirmed = await read();
      if (
        confirmed.config.dev.nickname !== current.config.dev.nickname ||
        (e16 &&
          (!isDeepStrictEqual(confirmed.config.net, current.config.net) ||
            !isDeepStrictEqual(confirmed.config.dev.usrTags, current.config.dev.usrTags)))
      )
        throw Error('PixLite configuration changed during save. Check the controller settings.');
      if (confirmed.saved && confirmed.enabled === enabled) return;
    }
    throw Error('Could not confirm the saved indicator setting. Check PixLite.');
  }

  async status() {
    const s = (await this.request('statusRead', { path: [''] }))?.status;
    if (!s || !Object.hasOwn(modes, s.mode)) throw Error('Invalid controller state.');
    return s;
  }
  // Powered outputs need a shorter window for fuse notifications.
  get sampleSeconds() {
    return isA4S(this.dev) && this.dev.pwrOut === true ? 1 : 2;
  }
  async statistics(config: State = {}, stream = false) {
    const power = isA4S(this.dev) && (this.dev.pwrOut === true || this.dev.pwrPixVolts === true);
    const path = [
      'dev',
      'pixData',
      ...(power ? ['pixPwrOuts'] : []),
      ...(outputs(this.dev, config).length ? ['auxData'] : []),
    ];
    if (stream && this.session) {
      if (this.subscribed?.join() !== path.join()) {
        // Subscription lifetime follows the verified socket. Drop disabled DMX paths too.
        if (this.subscribed)
          await this.request('statisticSub', { sub: false, path: this.subscribed });
        this.session.statistics = undefined;
        this.subscribed = path;
        await this.request('statisticSub', { sub: true, period: this.sampleSeconds, path }).catch(
          () => undefined,
        );
      }
      const sample = this.session.statistics;
      if (sample && Date.now() - sample.received < this.sampleSeconds * 2000 + 500)
        return sample.data;
    }
    // First sample, HTTP controllers and interrupted streams use a direct read.
    const data = (await this.request('statisticRead', { path }))?.statistic;
    if (!data?.dev) throw Error('Missing statistics.');
    return data;
  }
  async yieldDmx(port: number) {
    if (!Number.isSafeInteger(port) || port < 1) throw Error('Choose a DMX output.');
    const out = 'Aux:' + port;
    // Lo releases priority without changing the programmed fallback level.
    await this.run([{ req: 'progInt', params: { item: [{ out, op: 'Lo' }] } }]);
    const status = await this.status();
    if (status.outInt?.find((v: State) => v.out === out)?.progPri !== 'Lo')
      throw Error('DMX priority change could not be confirmed.');
  }
  async files(): Promise<string[]> {
    const r = await this.request('fileList', { pattern: ['*.scn', '*.pl'] });
    if (!Array.isArray(r?.files)) throw Error('File list unavailable.');
    return r.files
      .map((f: State) => f.file)
      .filter(filename)
      .sort();
  }
  // Never infer a blackout from missing intensity or stale live-input statistics.
  private async mutedSource(status: State) {
    const pix = status.outInt?.find((item: State) => item.out === 'Pix');
    if (pix?.progPri === 'Hi') return brightness(status, {}) === 0 ? 'programmed' : null;
    if (pix?.progPri !== 'Lo') return null;
    const stats = await this.request('statisticRead', { path: ['pixData.liveIntAv'] })
      .then((r) => r?.statistic)
      .catch(() => null);
    if (!stats || brightness(status, stats) !== 0) return null;
    return stats.pixData.liveIntAv ? 'live' : 'fallback';
  }

  async recall(
    file: string,
    before: State,
    options: {
      fadeMs: number;
      restore: number;
      override: boolean;
      amount?: number;
      fadingOff?: boolean;
    },
  ) {
    const { fadeMs, restore, override, amount } = options;
    if (amount !== undefined) {
      await this.run(playback(file, amount, fadeMs));
      return;
    }
    // Finish an interrupted Off before recall so the new file cannot fade to zero.
    const interrupt = options.fadingOff && (brightness(before, {}) ?? 0) > 0;
    const source = interrupt ? 'programmed' : await this.mutedSource(before);
    const confirmed = await this.run(playback(file, interrupt ? 0 : undefined, fadeMs));
    if (!source || (source === 'live' && !override)) return;
    // The desk or another client may have changed priority while the file loaded.
    if ((await this.mutedSource(confirmed)) !== source) return;
    try {
      await this.run([level(restore, 'Pix', 0, source === 'fallback' ? 'Set' : 'HiSet')]);
    } catch {
      throw Error('Playback started. Check pixel brightness before retrying.');
    }
  }

  async run(commands: Command[]) {
    let confirmed: State = {};
    for (const [index, cmd] of commands.entries()) {
      try {
        await this.identity();
        const result = await this.request(cmd.req, cmd.params);
        const error = playbackError(result?.status);
        if (error) throw Error(error);
        if (cmd.params.op === 'File') {
          const s = await this.status();
          const failure = playbackError(s);
          if (failure) throw Error(failure);
          if (active(s) !== cmd.params.file) throw Error('Playback could not be confirmed.');
          confirmed = s;
        }
        if (
          cmd.req === 'progInt' &&
          commands[index + 1]?.params.op === 'File' &&
          brightness(await this.status(), {}) !== 0
        )
          throw Error('Mute could not be confirmed.');
      } catch (e) {
        if (index)
          throw Error(
            'First action succeeded. Check the current file and brightness before retrying.',
          );
        throw e;
      }
    }
    return confirmed;
  }
}
