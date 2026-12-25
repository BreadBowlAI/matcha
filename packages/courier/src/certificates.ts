import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto';
import { isIP } from 'node:net';
import { createSecureContext, type SecureContext } from 'node:tls';

const DAY_MS = 86_400_000;
const GOOD_FOR_DAYS = 365;

/** The numbers that certificates use for things, as in RFC 5280. */
const is = {
  name: '2.5.4.3',
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
  keyId: '2.5.29.14',
  usage: '2.5.29.15',
  hosts: '2.5.29.17',
  authority: '2.5.29.19',
  signedBy: '2.5.29.35',
  purpose: '2.5.29.37',
  server: '1.3.6.1.5.5.7.3.1',
};

/**
 * Makes certificates for one program, to stand in for the sites it talks to. Only that program
 * is told to trust them, and the key behind them never leaves this process.
 */
export class Authority {
  /** What the program has to trust, as PEM. */
  readonly certificate: string;
  readonly #own = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  readonly #hosts = new Map<string, SecureContext>();

  constructor() {
    this.certificate = pem(make(this.#own.publicKey, this.#own));
  }

  for(host: string): SecureContext {
    const known = this.#hosts.get(host);
    if (known) return known;
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const made = createSecureContext({
      key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      cert: pem(make(publicKey, this.#own, host)),
    });
    this.#hosts.set(host, made);
    return made;
  }
}

/** One certificate: for a host, or for the authority itself. */
function make(
  subject: KeyObject,
  by: { publicKey: KeyObject; privateKey: KeyObject },
  host?: string,
): Uint8Array {
  const kind = list(id(is.ecdsaWithSha256));
  const now = Date.now();
  const uses = host
    ? [
        extension(is.authority, list(), true),
        extension(is.usage, piece(0x03, bytes(7, 0x80)), true), // Signing a connection.
        extension(is.purpose, list(id(is.server))),
        extension(is.hosts, list(hostName(host))),
        extension(is.signedBy, list(piece(0x80, fingerprint(by.publicKey)))),
      ]
    : [
        extension(is.authority, list(piece(0x01, bytes(0xff))), true),
        extension(is.usage, piece(0x03, bytes(2, 0x04)), true), // Signing certificates.
      ];
  const what = list(
    piece(0xa0, number(bytes(2))), // The third version.
    number(Buffer.concat([bytes(1), randomBytes(15)])),
    kind,
    nameOf('Matcha, for one program'),
    list(time(now - DAY_MS), time(now + GOOD_FOR_DAYS * DAY_MS)),
    nameOf(host ? 'Matcha, standing in' : 'Matcha, for one program'),
    subject.export({ type: 'spki', format: 'der' }),
    piece(0xa3, list(...uses, extension(is.keyId, piece(0x04, fingerprint(subject))))),
  );
  return list(what, kind, piece(0x03, bytes(0), sign('sha256', what, by.privateKey)));
}

const bytes = (...all: number[]) => Uint8Array.from(all);

/** Certificates are made of pieces: what it is, how long it is, and what is inside. */
function piece(tag: number, ...inside: Uint8Array[]): Uint8Array {
  const body = Buffer.concat(inside);
  const length: number[] = [];
  for (let left = body.length; left > 0; left >>= 8) length.unshift(left & 0xff);
  const size = body.length < 0x80 ? [body.length] : [0x80 | length.length, ...length];
  return Buffer.concat([bytes(tag, ...size), body]);
}
const list = (...inside: Uint8Array[]) => piece(0x30, ...inside);
const number = (value: Uint8Array) => piece(0x02, value);
const nameOf = (text: string) =>
  list(piece(0x31, list(id(is.name), piece(0x0c, Buffer.from(text)))));
const time = (at: number) =>
  piece(0x17, Buffer.from(`${new Date(at).toISOString().replace(/\D/g, '').slice(2, 14)}Z`));
const extension = (kind: string, value: Uint8Array, isCritical = false) =>
  list(id(kind), ...(isCritical ? [piece(0x01, bytes(0xff))] : []), piece(0x04, value));

function id(dotted: string): Uint8Array {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number);
  const packed = [first * 40 + second, ...rest].flatMap((part) => {
    const digits = [part & 0x7f];
    for (let left = part >> 7; left > 0; left >>= 7) digits.unshift((left & 0x7f) | 0x80);
    return digits;
  });
  return piece(0x06, bytes(...packed));
}

function hostName(host: string): Uint8Array {
  if (isIP(host) === 4) return piece(0x87, bytes(...host.split('.').map(Number)));
  return piece(0x82, Buffer.from(host));
}

const fingerprint = (key: KeyObject) =>
  createHash('sha1')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest();

const pem = (certificate: Uint8Array) =>
  `-----BEGIN CERTIFICATE-----\n${Buffer.from(certificate)
    .toString('base64')
    .replace(/.{64}(?=.)/g, '$&\n')}\n-----END CERTIFICATE-----\n`;
