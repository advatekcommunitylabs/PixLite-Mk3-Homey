import { en } from './i18n';
import http from 'node:http';
import WebSocket from 'ws';
import tls from 'node:tls';
import { isIPv4 } from 'node:net';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Certificate, CertificateChainValidationEngine } from 'pkijs';

const root = new X509Certificate(readFileSync(path.join(__dirname, 'root.pem')));
const fingerprint = '221B86C50A93C056979C28E7822FD30C58C01E48B7A34B5F8C4AB78D58510344';
const anyUsage = '2.5.29.37.0';

// PixLite certificates identify the controller by MAC and use Any EKU.
// Authenticate the actual socket before allowing HTTP to write any bytes.
export async function verifyPeer(peer: tls.DetailedPeerCertificate, mac: string) {
  const leaf = new X509Certificate(peer.raw);
  const issuer = new X509Certificate(peer.issuerCertificate.raw);
  const chain = [root, issuer, leaf];
  const fail = () => {
    throw Error(en('errors.check_the_controller_label_and_advatek_certificate'));
  };
  if (
    root.fingerprint256.replaceAll(':', '') !== fingerprint ||
    !root.verify(root.publicKey) ||
    !issuer.ca ||
    leaf.ca ||
    !/^[a-f0-9]{12}$/i.test(mac) ||
    leaf.subject.toUpperCase() !== 'CN=' + mac.toUpperCase() ||
    leaf.subjectAltName ||
    leaf.keyUsage?.join() !== anyUsage ||
    !leaf.verify(issuer.publicKey) ||
    !issuer.verify(root.publicKey)
  )
    fail();
  const certs = chain.map((c) => Certificate.fromBER(c.raw));
  for (const [i, c] of chain.entries()) {
    const parsed = certs[i],
      key = c.publicKey.asymmetricKeyDetails;
    const ids = parsed.extensions?.map((e) => e.extnID) ?? [];
    if (
      new Set(ids).size !== ids.length ||
      !ids.includes('2.5.29.19') ||
      parsed.extensions?.some(
        (e) => e.critical && !['2.5.29.19', '2.5.29.15', '2.5.29.37'].includes(e.extnID),
      )
    )
      fail();
    const bounds = parsed.extensions?.find((e) => e.extnID === '2.5.29.16')?.parsedValue;
    if (
      ids.includes('2.5.29.16') &&
      (!bounds || bounds.notBefore > Date.now() || bounds.notAfter < Date.now() + 10000)
    )
      fail();
    const usage = parsed.extensions?.find((x) => x.extnID === '2.5.29.15');
    if (
      Date.parse(c.validFrom) > Date.now() ||
      Date.parse(c.validTo) < Date.now() + 10000 ||
      parsed.extensions?.some((x) => x.extnID === '2.16.840.1.113730.1.1') ||
      !/^(1\.2\.840\.113549\.1\.1\.1[123]|1\.2\.840\.10045\.4\.3\.[234])$/.test(
        parsed.signatureAlgorithm.algorithmId,
      )
    )
      fail();
    if (
      i === 2
        ? !!usage || parsed.subject.typesAndValues.length !== 1
        : !(usage?.parsedValue?.valueBlock?.valueHexView?.[0] & 4) ||
          c.keyUsage?.some((k) => k !== anyUsage && k !== '1.3.6.1.5.5.7.3.1')
    )
      fail();
    if (c.publicKey.asymmetricKeyType === 'rsa') {
      if (
        !key?.modulusLength ||
        key.modulusLength < 2048 ||
        key.modulusLength > 4096 ||
        key.publicExponent !== 65537n
      )
        fail();
    } else if (!['prime256v1', 'secp384r1'].includes(key?.namedCurve ?? '')) fail();
  }
  const check = await new CertificateChainValidationEngine({
    trustedCerts: [certs[0]],
    certs: certs.slice(1),
  }).verify();
  if (!check.result) fail();
}

async function secure(ip: string, mac: string) {
  return new Promise<tls.TLSSocket>((resolve, reject) => {
    // Standard hostname verification cannot handle the MAC-only profile.
    // This handshake socket stays private until verifyPeer succeeds.
    const socket = tls.connect({
      host: ip,
      port: 4443,
      minVersion: 'TLSv1.2',
      ca: root.toString(),
      rejectUnauthorized: false,
    });
    const fail = (error = Error(en('errors.cannot_verify_pixlite_https_check_address_mac_and_certificate'))) => {
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    };
    const lost = () => fail(new SessionLost(en('errors.pixlite_connection_interrupted')));
    const timer = setTimeout(lost, 5000);
    socket.once('error', lost);
    socket.once('secureConnect', async () => {
      try {
        if (
          !socket.authorized &&
          !['INVALID_PURPOSE', 'ERR_TLS_CERT_ALTNAME_INVALID'].includes(
            String(socket.authorizationError),
          )
        )
          return fail();
        await verifyPeer(socket.getPeerCertificate(true), mac);
        if (socket.destroyed) return fail();
        clearTimeout(timer);
        resolve(socket);
      } catch {
        fail();
      }
    });
  });
}
export class AccessError extends Error {}
export class SessionLost extends Error {}
export type Connection = {
  ip: string;
  mac: string;
  https: boolean;
  user: 'admin' | 'oper';
  auth: string;
};
type Request = { req: string; id: number; params: object };

function checkConnection(c: Connection) {
  if (
    !isIPv4(c.ip) ||
    !['oper', 'admin'].includes(c.user) ||
    (c.auth && (!c.https || !/^[a-zA-Z0-9_-]{43}$/.test(c.auth)))
  )
    throw Error(en('errors.invalid_connection_settings'));
}

export async function exchange(c: Connection, body?: Request) {
  checkConnection(c);
  const socket = c.https ? await secure(c.ip, c.mac) : undefined;
  const data = body ? Buffer.from(JSON.stringify(body)) : undefined;
  const url = body ? '/v1.10/?user=' + c.user + (c.auth ? '&auth=' + c.auth : '') : '/ver';
  return new Promise<any>((resolve, reject) => {
    const request = http.request({
      host: c.ip,
      port: c.https ? 4443 : 80,
      path: url,
      method: body ? 'POST' : 'GET',
      ...(socket ? { createConnection: () => socket } : { agent: false as const }),
      headers: {
        Connection: 'close',
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}),
      },
    });
    const timer = setTimeout(() => request.destroy(Error(en('errors.timeout'))), 5000);
    const fail = () => {
      clearTimeout(timer);
      request.destroy();
      reject(new SessionLost(en('errors.pixlite_did_not_respond_check_the_local_network')));
    };
    request.once('error', fail).once('response', (res) => {
      let size = 0;
      const parts: Buffer[] = [];
      res
        .on('error', fail)
        .on('aborted', fail)
        .on('data', (part: Buffer) => {
          if ((size += part.length) > 1048576) return fail();
          parts.push(part);
        })
        .on('end', () => {
          clearTimeout(timer);
          if (res.statusCode === 401 || res.statusCode === 403)
            return reject(new AccessError(en('errors.check_the_pixlite_account_and_password')));
          try {
            if (res.statusCode !== 200) throw Error();
            resolve(JSON.parse(Buffer.concat(parts).toString()));
          } catch {
            reject(Error(en('errors.invalid_pixlite_response_check_access_and_firmware')));
          }
        });
    });
    request.end(data);
  });
}

async function openSocket(c: Connection) {
  // Send credentials only over the socket whose Advatek certificate we verified.
  const tlsSocket = await secure(c.ip, c.mac);
  const query = 'user=' + c.user + (c.auth ? '&auth=' + c.auth : '');
  return new WebSocket('wss://' + c.ip + ':4443/v1.10?' + query, {
    createConnection: () => tlsSocket,
    perMessageDeflate: false,
    maxPayload: 1048576,
    handshakeTimeout: 5000,
  });
}

// The device queue serialises commands, so one pending reply per controller is enough.
export class SecureSession {
  private socket?: WebSocket;
  private pending?: {
    req: string;
    id: number;
    resolve: (reply: any) => void;
    reject: (error: Error) => void;
  };
  private stopped = false;
  private retryAfter = 0;
  filesChanged = false;
  configChanged = false;
  statistics?: { received: number; data: Record<string, unknown> };

  constructor(private readonly connect = openSocket) {}

  get connected() {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  async open(c: Connection) {
    checkConnection(c);
    if (this.stopped || !c.https || Date.now() < this.retryAfter)
      throw Error(en('errors.pixlite_session_unavailable'));
    if (this.connected) return;
    const ws = await this.connect(c);
    if (this.stopped) {
      ws.on('error', () => {});
      ws.terminate();
      throw Error(en('errors.pixlite_session_closed'));
    }
    this.socket = ws;
    this.statistics = undefined;
    this.configChanged = true;
    this.filesChanged = true;
    return new Promise<void>((resolve, reject) => {
      const fail = (err = new SessionLost(en('errors.pixlite_connection_closed_check_controller_status'))) => {
        reject(err);
        if (this.socket !== ws) return;
        this.socket = undefined;
        this.pending?.reject(err);
        ws.terminate();
      };
      ws.once('open', resolve);
      ws.on('error', () => fail());
      ws.once('close', (code) =>
        fail(
          code === 4001 ? new AccessError(en('errors.check_the_pixlite_account_and_password')) : undefined,
        ),
      );
      ws.on('message', (data) => {
        if (this.socket !== ws) return;
        try {
          const message = JSON.parse(data.toString());
          if (message.notify === 'statisticSub' && message.params?.statistic?.dev) {
            this.statistics = { received: Date.now(), data: message.params.statistic };
            return;
          }
          if (message.notify === 'configChange') {
            this.configChanged = true;
            return;
          }
          if (message.notify === 'fileChange') {
            this.filesChanged = true;
            return;
          }
          if (message.notify === 'disconnect') {
            const code = message.params?.reason?.code;
            if (code === 0) {
              this.retryAfter = Date.now() + 60000;
              return fail(Error(en('errors.pixlite_connection_closed_too_many_clients')));
            }
            fail(code === 1 ? new AccessError(en('errors.check_the_pixlite_password')) : undefined);
          } else if (
            !message.notify &&
            this.pending &&
            message.id === undefined &&
            message.resp === this.pending.req &&
            message.err?.code === 10
          ) {
            // Firmware can omit the request ID when it denies an operation.
            this.pending.reject(
              new AccessError(en('errors.check_the_operating_mode_and_account_permissions')),
            );
          } else if (!message.notify && this.pending && message.id === this.pending.id) {
            this.pending.resolve(message);
          }
        } catch {
          fail(Error(en('errors.invalid_pixlite_message')));
        }
      });
    });
  }

  async request(body: Request) {
    const ws = this.socket;
    if (!ws || !this.connected) throw new SessionLost(en('errors.pixlite_session_unavailable'));
    if (this.pending) throw Error(en('errors.pixlite_session_unavailable'));
    // Clear before sending so notifications during a read survive the response.
    if (body.req === 'configRead') this.configChanged = false;
    if (body.req === 'fileList') this.filesChanged = false;
    // A timeout may follow a successful write. Only a new identity check can reopen the session.
    const timer = setTimeout(() => ws.terminate(), 5000);
    try {
      return await new Promise<any>((resolve, reject) => {
        this.pending = { req: body.req, id: body.id, resolve, reject };
        ws.send(JSON.stringify(body), (error) => {
          if (error) ws.terminate();
        });
      });
    } finally {
      clearTimeout(timer);
      this.pending = undefined;
    }
  }

  close() {
    this.stopped = true;
    this.socket?.close();
  }
}
