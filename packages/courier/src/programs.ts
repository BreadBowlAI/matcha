import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as ask } from 'node:https';
import { connect, type Socket } from 'node:net';
import { type Duplex, pipeline } from 'node:stream';
import { rootCertificates, TLSSocket } from 'node:tls';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { type Courier, type Program, putIn, randomId, type Secret } from '@matcha/core';
import { MatchaError, siteCovers } from '@matcha/protocol';
import { checkAddress } from './addresses.ts';
import { Authority } from './certificates.ts';
import { keyFor } from './keys.ts';
import { nameSecrets } from './naming.ts';

const FORGOTTEN_AFTER_MS = 24 * 3_600_000;
/** These are about one connection, and there are two here. */
const ONE_CONNECTION = /^(connection|keep-alive|proxy-.*|te|trailer|upgrade)$/i;
/** Asking for this address says that the program is done. No site can be called this. */
export const DONE = 'done.invalid:443';
/** `[secret: name]`, the way it looks once a program has put it in an address. */
const IN_ADDRESS = /(?:\[|%5B)secret(?::|%3A)(?: |%20|\+)([a-z0-9-]+)(?:\]|%5D)/gi;

export interface CourierOptions {
  /** The secrets a program may use, values included. */
  secrets: (program: Program) => Promise<Secret[]>;
  /** A key was used, for the first time by this program on this site. For the log. */
  used: (program: Program, secret: string, host: string) => void;
  allowPrivate: boolean;
  /** One more certificate to trust, for sites on your own network. */
  trust?: string | undefined;
}

interface Known {
  program: Program;
  authority: Authority;
  usedAt: number;
  used: Set<string>;
}

interface Trip extends Known {
  pass: string;
  /** Where the program wants to go, like https://api.example.com */
  origin: string;
}

/**
 * Lets programs use keys without holding one. A program sends its requests through here, with
 * `[secret: name]` where a key belongs. On the way to the key's own site that becomes the key.
 * Connections to all other sites pass through unopened.
 */
export class LocalCourier implements Courier {
  readonly #options: CourierOptions;
  readonly #known = new Map<string, Known>();
  readonly #trips = new WeakMap<object, Trip>();
  /** Never listens. It only reads the connections that `connect` opens up. */
  readonly #reader = createServer((request, response) => {
    this.#carry(request, response).catch((error: unknown) => explain(request, response, error));
  });

  constructor(options: CourierOptions) {
    this.#options = options;
    this.#reader.requestTimeout = 0;
  }

  async admit(program: Program): Promise<{ pass: string; certificate: string }> {
    this.#forgetOld();
    const pass = randomId(32);
    const authority = new Authority();
    this.#known.set(pass, { program, authority, usedAt: Date.now(), used: new Set() });
    return { pass, certificate: authority.certificate };
  }

  /** Of programs that were killed before they could say that they were done. */
  #forgetOld(): void {
    for (const [pass, { usedAt }] of this.#known) {
      if (Date.now() - usedAt > FORGOTTEN_AFTER_MS) this.#known.delete(pass);
    }
  }

  /** Answers a program that asks for a connection to a site. */
  async connect(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => socket.destroy());
    const ready = () => socket.write('HTTP/1.1 200 Connected\r\n\r\n');
    const refuse = (status: string, more: string[] = []) =>
      socket.end(
        `${[`HTTP/1.1 ${status}`, ...more, 'Content-Length: 0', 'Connection: close'].join('\r\n')}\r\n\r\n`,
      );
    const pass = passIn(request.headers['proxy-authorization']);
    this.#forgetOld();
    const known = this.#known.get(pass);
    if (!known) {
      // Some programs, like git, only send their pass after this answer.
      return void refuse('407 Pass Needed', ['Proxy-Authenticate: Basic realm="Matcha"']);
    }
    if (request.url === DONE) {
      this.#known.delete(pass);
      return void refuse('200 Forgotten');
    }
    known.usedAt = Date.now();
    let origin: string;
    let secrets: Secret[];
    try {
      origin = new URL(checkAddress(`https://${request.url}`, this.#options.allowPrivate)).origin;
      secrets = await this.#options.secrets(known.program);
    } catch {
      return void refuse('403 Not Allowed');
    }
    const { hostname, port } = new URL(origin);
    const isOurs = secrets.some(
      ({ kind, sites }) => kind === 'api_key' && sites.some((site) => siteCovers(site, origin)),
    );
    if (!isOurs) {
      const site = connect(Number(port || 443), hostname.replace(/^\[|\]$/g, ''));
      let isThere = false;
      site.once('connect', () => {
        isThere = true;
        ready();
        site.write(head);
        pipeline(socket, site, socket, () => {});
      });
      site.once('error', () => {
        if (isThere) socket.destroy();
        else refuse('502 No Answer');
      });
      return;
    }
    ready();
    socket.unshift(head);
    const opened = new TLSSocket(socket as Socket, {
      isServer: true,
      secureContext: known.authority.for(hostname),
      ALPNProtocols: ['http/1.1'],
    });
    opened.on('error', () => opened.destroy());
    this.#trips.set(opened, { ...known, pass, origin });
    this.#reader.emit('connection', opened);
  }

  async #carry(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const trip = this.#trips.get(request.socket);
    if (!trip || !request.url?.startsWith('/')) {
      throw new MatchaError('BAD_INPUT', 'That request can not be carried.');
    }
    const { origin, pass, program, used } = trip;
    if (!this.#known.has(pass)) {
      throw new MatchaError('NOT_ALLOWED', 'The program that this pass was for is done.');
    }
    const { hostname, port, host } = new URL(origin);
    // Asked again each time, because a person can take a secret back.
    const secrets = await this.#options.secrets(program);
    const value = (name: string) => {
      const key = keyFor(name, origin, secrets);
      const line = `${name} ${host}`;
      if (!used.has(line)) this.#options.used(program, name, host);
      used.add(line);
      return key;
    };
    const path = request.url.replaceAll(IN_ADDRESS, (_, name: string) =>
      encodeURIComponent(value(name.toLowerCase())),
    );
    // The site's own name, whatever the program says. On shared servers that name decides
    // whose site gets the request. And plain text, so that a key in the answer can be found.
    const headers = ['Host', host, 'Accept-Encoding', 'identity'];
    for (const [name, text] of pairs(request.rawHeaders)) {
      if (ONE_CONNECTION.test(name) || /^(host|accept-encoding)$/i.test(name)) continue;
      headers.push(
        name,
        name.toLowerCase() === 'authorization' ? login(text, value) : putIn(text, value),
      );
    }
    const { method } = request;
    const { trust } = this.#options;
    const ca = trust && [...rootCertificates, trust];
    const upstream = ask({ hostname, port: port || 443, method, path, headers, ...(ca && { ca }) });
    response.once('close', () => response.writableFinished || upstream.destroy());
    const answer = await new Promise<IncomingMessage>((resolve, reject) => {
      upstream.once('response', resolve);
      upstream.once('error', (error) =>
        reject(new MatchaError('SITE_CHANGED', `${host} did not answer. ${error.message}`)),
      );
      request.pipe(upstream);
    });
    bringBack(answer, response, secrets, method === 'HEAD');
  }
}

/** Passes an answer on, as it comes in, with every key in it back to its name. */
function bringBack(
  answer: IncomingMessage,
  response: ServerResponse,
  secrets: Secret[],
  isEmpty: boolean,
): void {
  const { statusCode = 502, statusMessage = '' } = answer;
  const encoding = answer.headers['content-encoding'] ?? 'identity';
  const open = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }[encoding];
  const names = nameSecrets(secrets);
  const headers = pairs(answer.rawHeaders).flatMap(([name, text]) => {
    // A name can be longer or shorter than its key, so the old length may be wrong.
    const isAboutSize = /^(content-length|transfer-encoding)$/i.test(name) && !isEmpty;
    const isDone = open && /^content-encoding$/i.test(name) && !isEmpty;
    return ONE_CONNECTION.test(name) || isAboutSize || isDone ? [] : [name, names.inText(text)];
  });
  response.writeHead(statusCode, statusMessage, headers);
  const done = () => {};
  if (isEmpty || !open) pipeline(answer, names.inStream(), response, done);
  else pipeline(answer, open(), names.inStream(), response, done);
}

/** A program that asks for something impossible gets told what to do, where it will show. */
function explain(request: IncomingMessage, response: ServerResponse, error: unknown): void {
  request.resume();
  if (response.headersSent) return void response.destroy();
  const known = error instanceof MatchaError ? error : undefined;
  if (!known) console.error(error);
  const status = known?.code === 'SITE_CHANGED' ? 502 : 403;
  const why = known?.message ?? 'Something went wrong inside Matcha.';
  response.writeHead(status, { 'content-type': 'text/plain', 'x-from': 'matcha' });
  response.end(`Matcha: ${why}${known?.next ? `\nNext: matcha ${known.next}` : ''}\n`);
}

function pairs(raw: string[]): [name: string, text: string][] {
  return raw.flatMap(
    (name, at) => (at % 2 === 0 ? [[name, raw[at + 1] ?? ''] as const] : []) as [],
  );
}

/** "Basic" logins are packed up, so the name of the key is inside. */
function login(text: string, value: (name: string) => string): string {
  const packed = /^Basic\s+(\S+)$/i.exec(text)?.[1];
  if (!packed) return putIn(text, value);
  const inside = Buffer.from(packed, 'base64').toString('utf8');
  return `Basic ${Buffer.from(putIn(inside, value)).toString('base64')}`;
}

/** Programs send it as the password in the address of their proxy. */
function passIn(header = ''): string {
  const packed = /^Basic\s+(\S+)$/i.exec(header)?.[1] ?? '';
  return Buffer.from(packed, 'base64').toString('utf8').split(':')[1] ?? '';
}
