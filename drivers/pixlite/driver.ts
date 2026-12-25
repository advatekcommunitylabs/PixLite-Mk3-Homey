import { en, localizeError } from '../../lib/i18n';
import Homey from 'homey';
import type PairSession from 'homey/lib/PairSession';
import { createHash } from 'node:crypto';
import { controls } from '../../lib/white';
import { discover } from '../../lib/discovery';
import { actions, adminActions, PixLite } from '../../lib/pixlite';
import { readings, isSensor } from '../../lib/readings';
import type { Connection } from '../../lib/transport';
import type Device from './device';
import { pairingIcon } from './pairing-icon';

function normaliseMac(value: unknown) {
  return String(value).replace(/[:\s-]/g, '').toUpperCase();
}

class Driver extends Homey.Driver {
  async onInit() {
    const flow = this.homey.flow;
    for (const id of [
      ...Object.keys(actions),
      'play_scene',
      'play_playlist',
      'play_scene_level',
      'play_playlist_level',
      'white_brightness',
      'dmx',
      'yield_dmx',
      'is_mode',
      'playing',
      'online',
      'fault',
      'has_dmx',
      'reading',
    ]) {
      const condition = ['is_mode', 'playing', 'online', 'fault', 'has_dmx', 'reading'].includes(
        id,
      );
      const card = condition ? flow.getConditionCard(id) : flow.getActionCard(id);
      const field = id.startsWith('play')
        ? 'file'
        : id.endsWith('dmx')
          ? 'port'
          : id === 'reading'
            ? 'metric'
            : null;
      if (field)
        card.registerArgumentAutocompleteListener(field, async (query, args) =>
          args.device.choices(id, query),
        );
      card.registerRunListener(async (args) => args.device.flow(id, args));
    }
  }

  async onPairListDevices(signal?: AbortSignal) {
    return (await discover(signal)).map((d) => ({
      name: d.name,
      data: { id: d.mac },
      store: { ip: d.ip },
    }));
  }

  onPair(session: PairSession) {
    this.setup(session);
  }
  onRepair(session: PairSession, device: Device) {
    this.setup(session, device);
  }

  private setup(session: PairSession, existing?: Device) {
    const scan = new AbortController();
    const paired = (mac: string) =>
      this.getDevices().some((device) => normaliseMac(device.getData().id) === mac);
    const checkPairing = (mac: string) => {
      if (!existing && paired(mac))
        throw Error(en('errors.already_paired_open_the_device_in_homey_and_choose_maintenance_try_to_repai'));
    };
    // Pair and Repair share the same view. Repair is locked to the original controller.
    session.setHandler('account', async () => existing?.getStoreValue('connection').user ?? null);
    session.setHandler('disconnect', () => scan.abort());
    session.setHandler('scan', async () => {
      const results = await this.onPairListDevices(scan.signal);
      return results
        .filter((d) => !existing || normaliseMac(d.data.id) === normaliseMac(existing.getData().id))
        .map((d) => ({
          mac: d.data.id,
          name: d.name,
          ip: d.store.ip,
          paired: !existing && paired(normaliseMac(d.data.id)),
        }))
        .sort((a, b) => Number(a.paired) - Number(b.paired));
    });
    session.setHandler('connect', async (input) => {
      try {
      const mac = normaliseMac(input.mac);
      if (!/^[0-9A-F]{12}$/.test(mac) || (existing && normaliseMac(existing.getData().id) !== mac))
        throw Error(en('errors.check_the_mac_on_the_pixlite_label'));
      checkPairing(mac);
      if (input.user !== 'oper' && input.user !== 'admin') throw Error(en('errors.choose_a_pixlite_account'));
      if (input.https !== true && input.password) throw Error(en('errors.use_https_for_password_access'));
      const connection: Connection = {
        ip: input.ip,
        mac,
        user: input.user,
        https: input.https === true,
        auth: input.password ? createHash('sha256').update(input.password).digest('base64url') : '',
      };
      const client = new PixLite(connection);
      try {
        const info = await client.identity();
        const status = await client.status();
        if (existing) {
          client.close();
          await existing.reconnect(connection);
          return null;
        }
        // Homey evaluates capability filters for Flow cards at pairing time.
        const config = await client.config(true);
        const stats = await client.statistics(config).catch(() => ({}));
        const sensors = Object.keys(readings(info, config, status, stats)).filter(
          (id) => isSensor(id) || id === 'show_health' || id === 'show_storage',
        );
        // Another pairing session may have finished during the network reads.
        checkPairing(mac);
        return {
          name: config.dev?.nickname?.trim() || info.prodName,
          ...pairingIcon(info),
          ...(typeof config.dev?.indsEn === 'boolean' && {
            settings: { indicator_leds: config.dev.indsEn },
          }),
          capabilities: [
            ...this.manifest.capabilities.filter(
              (id) =>
                !sensors.includes(id) &&
                (connection.user === 'admin' ||
                  !adminActions.some((action) => id === 'button.' + action)),
            ),
            ...controls(config.pix.colorType, 'independent'),
            ...sensors,
          ],
          data: { id: mac },
          store: { connection },
        };
      } finally {
        client.close();
      }
      } catch (error) { throw localizeError(this.homey, error); }
    });
  }
}

export = Driver;
