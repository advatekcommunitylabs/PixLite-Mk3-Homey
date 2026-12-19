import dgram from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';

export const MK3 = 0x50697833;
export type Found = { mac: string; ip: string; name: string };

// Use the verified product name, never the editable controller nickname.
export function deviceIcon(product: string, choice?: string) {
  if (choice === 'strip') return '/pixel-strip.svg';
  if (choice === 'matrix') return '/pixel-matrix.svg';
  if (/\bE16-S\b/i.test(product)) return '/e16-s.svg';
  if (/\bE4-S\b/i.test(product)) return '/e4-s.svg';
  if (/\b(T8|T16X)-S\b/i.test(product)) return '/transmitter.svg';
  return '/icon.svg';
}

// ADAR discovery only. Exclude previous replies to keep subsequent rounds small.
export function query(known: string[]) {
  const ids = known.slice(0, 50);
  const b = Buffer.alloc(34 + 6 * ids.length);
  b.write('DiscProt');
  b.writeUInt16BE(0x1201, 8);
  b.writeUInt16BE(0x0101, 10);
  b.writeUInt32BE(MK3, 12);
  b.fill(255, 16, 20);
  b.fill(255, 26, 32);
  b.writeUInt16BE(ids.length, 32);
  ids.forEach((id, i) => b.write(id, 34 + 6 * i, 6, 'hex'));
  return b;
}

export function parseReply(b: Buffer, source: string): Found | undefined {
  if (
    b.length < 14 ||
    b.length > 8192 ||
    b.toString('latin1', 0, 8) !== 'DiscProt' ||
    b.readUInt32BE(8) !== 0x21020101
  )
    return;
  try {
    const v = JSON.parse(b.toString('utf8', 12));
    if (
      v.prodFamily !== MK3 ||
      v.inEmergRecovery ||
      !v.hasWebIf ||
      v.ipAddr !== source ||
      !isIPv4(source) ||
      typeof v.macAddr !== 'string' ||
      !/^[0-9a-f]{12}$/i.test(v.macAddr) ||
      typeof v.prodName !== 'string' ||
      !/^PixLite [\w-]+ Mk3$/i.test(v.prodName)
    )
      return;
    return { mac: v.macAddr.toUpperCase(), ip: source, name: v.prodName };
  } catch {
    return;
  }
}

function scan(address: string, signal?: AbortSignal) {
  return new Promise<Found[]>((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const found = new Map<string, Found>();
    const conflicts = new Set<string>();
    let packets = 0;
    let timer: NodeJS.Timeout,
      closed = false;
    function finish(error?: Error) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      try {
        socket.close();
      } catch {
        /* bind failed */
      }
      if (error) reject(error);
      else resolve([...found.values()].filter((d) => !conflicts.has(d.mac)));
    }
    function cancel() {
      finish();
    }
    function send(round: number) {
      if (closed) return;
      if (round === 4) return finish();
      const count = found.size;
      const dest = round < 2 ? '239.255.251.1' : '255.255.255.255';
      socket.send(query([...found.keys()]), 49151, dest, (err) => {
        if (err) finish(err);
      });
      timer = setTimeout(() => send(round === 0 && found.size === count ? 2 : round + 1), 600);
    }
    socket.on('error', finish).on('message', (data, remote) => {
      const hit = parseReply(data, remote.address);
      if (++packets > 512) return finish();
      if (!hit) return;
      for (const prev of found.values()) {
        if ((prev.ip === hit.ip) !== (prev.mac === hit.mac)) {
          conflicts.add(hit.mac);
          conflicts.add(prev.mac);
        }
      }
      found.set(hit.mac, hit);
    });
    socket.bind(0, '0.0.0.0', () => {
      if (closed) return;
      try {
        // Replies arrive on the sending socket's ephemeral port.
        socket.addMembership('239.255.251.2', address);
        socket.setMulticastInterface(address);
        socket.setMulticastTTL(1);
        socket.setBroadcast(true);
        send(0);
      } catch {
        finish(new Error('Cannot join PixLite discovery group'));
      }
    });
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

export async function discover(signal?: AbortSignal) {
  const adapters = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && !a.internal && a.family === 'IPv4');
  const scans = await Promise.allSettled(adapters.map((a) => scan(a!.address, signal)));
  if (!scans.some((r) => r.status === 'fulfilled'))
    throw Error('Check the Homey LAN connection and multicast access.');
  const devices = new Map<string, Found>();
  for (const s of scans)
    if (s.status === 'fulfilled') for (const d of s.value) devices.set(d.mac, d);
  return [...devices.values()];
}
