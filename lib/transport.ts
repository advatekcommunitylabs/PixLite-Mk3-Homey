import http from 'node:http';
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
    throw Error('Check the controller label and Advatek certificate.');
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
    const fail = () => {
      clearTimeout(timer);
      socket.destroy();
      reject(Error('Cannot verify PixLite HTTPS. Check address, MAC and certificate.'));
    };
    const timer = setTimeout(fail, 5000);
    socket.once('error', fail);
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
export type Connection = {
  ip: string;
  mac: string;
  https: boolean;
  user: 'admin' | 'oper';
  auth: string;
};
export async function exchange(c: Connection, body?: { req: string; id: number; params: object }) {
  if (
    !isIPv4(c.ip) ||
    !['oper', 'admin'].includes(c.user) ||
    (c.auth && (!c.https || !/^[a-zA-Z0-9_-]{43}$/.test(c.auth)))
  )
    throw Error('Invalid connection settings.');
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
    const timer = setTimeout(() => request.destroy(Error('Timeout')), 5000);
    const fail = () => {
      clearTimeout(timer);
      request.destroy();
      reject(Error('PixLite did not respond. Check the local network.'));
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
            return reject(new AccessError('Check the PixLite account and password.'));
          try {
            if (res.statusCode !== 200) throw Error();
            resolve(JSON.parse(Buffer.concat(parts).toString()));
          } catch {
            reject(Error('Invalid PixLite response. Check access and firmware.'));
          }
        });
    });
    request.end(data);
  });
}
