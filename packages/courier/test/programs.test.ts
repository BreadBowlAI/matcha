import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, request } from 'node:http';
import { request as ask, createServer as createSite } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { text } from 'node:stream/consumers';
import { connect as open } from 'node:tls';
import { gzipSync } from 'node:zlib';
import type { Program, Secret } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Authority } from '../src/certificates.ts';
import { DONE, LocalCourier } from '../src/index.ts';

const key = 'sk-test-0123456789';
const program: Program = { tenant: 'local', agent: 'a', env: 'main' };
const real = new Authority();
const used = vi.fn();
const closers: (() => void)[] = [];
let port: number;
let door: number;
let pass: string;
let trusted: string;
let secrets: Secret[];
let courier: LocalCourier;

const ofProgram = async ({ agent }: Program) => {
  if (agent === 'gone') throw new Error('The key of this agent was taken back.');
  return secrets;
};
const portOf = (server: { address(): unknown }) => (server.address() as AddressInfo).port;

beforeAll(async () => {
  /** A site that repeats what it got, in different ways. */
  const site = createSite(
    { SNICallback: (_, done) => done(null, real.for('localhost')) },
    async (request, response) => {
      const { method, url, headers } = request;
      const echo = JSON.stringify({ method, url, headers, body: await text(request) });
      if (url === '/packed') {
        response.setHeader('content-encoding', 'gzip');
        return response.end(gzipSync(key));
      }
      if (url === '/halves') {
        response.write(`so it is ${key.slice(0, 7)}`);
        return setTimeout(() => response.end(`${key.slice(7)}, and that is é`), 20);
      }
      if (url === '/slowly') {
        response.write('data: first\n\n');
        return setTimeout(() => response.end('data: second\n\n'), 5_000).unref();
      }
      response.setHeader('content-length', Buffer.byteLength(echo));
      response.setHeader('x-key', `${headers.authorization}`);
      response.end(echo);
    },
  ).listen(0, '127.0.0.1');
  await once(site, 'listening');
  port = portOf(site);
  secrets = [
    { name: 'shop', kind: 'api_key', sites: [`localhost:${port}`], value: key },
    { name: 'elsewhere', kind: 'api_key', sites: ['example.com'], value: 'another key' },
    { name: 'login', kind: 'login', sites: [`localhost:${port}`], value: 'a password' },
  ];
  const options = { secrets: ofProgram, used, trust: real.certificate };
  courier = new LocalCourier({ ...options, allowPrivate: true });
  const matcha = createServer().on('connect', (...all) => void courier.connect(...all));
  matcha.listen(0, '127.0.0.1');
  await once(matcha, 'listening');
  door = portOf(matcha);
  ({ pass, certificate: trusted } = await courier.admit(program));
  closers.push(...[site, matcha].map((server) => () => void server.close().closeAllConnections()));
});
afterAll(() => {
  for (const close of closers) close();
});

/** What a program does when it is told to use a proxy. */
async function tunnel(to: string, password = pass): Promise<{ status?: number; socket: Duplex }> {
  const headers = {
    'proxy-authorization': `Basic ${Buffer.from(`matcha:${password}`).toString('base64')}`,
  };
  const asked = request({ port: door, method: 'CONNECT', path: to, headers }).end();
  const [{ statusCode: status }, socket] = (await once(asked, 'connect')) as [
    IncomingMessage,
    Duplex,
  ];
  return { ...(status && { status }), socket };
}
async function send(
  path: string,
  { headers = {}, body, ca = trusted }: { headers?: object; body?: string; ca?: string } = {},
): Promise<IncomingMessage> {
  const { socket } = await tunnel(`localhost:${port}`);
  const createConnection = () => open({ socket, ca, servername: 'localhost' });
  const method = body === undefined ? 'GET' : 'POST';
  const asked = ask(`https://localhost:${port}${path}`, {
    ...{ createConnection, method, headers: headers as Record<string, string> },
  });
  asked.end(body);
  return ((await once(asked, 'response')) as [IncomingMessage])[0];
}
/** What the site got, by its own account, but as the program sees it. */
const echo = async (...all: Parameters<typeof send>) => {
  const answer = await send(...all);
  const seen = await text(answer);
  expect(seen).not.toContain(key);
  expect(answer.headers['x-key']).not.toContain(key);
  return JSON.parse(seen);
};

describe('a program that uses keys', () => {
  it('has a pass until it is done, and for as long as its agent may use keys', async () => {
    const home = `localhost:${port}`;
    const { pass: own } = await courier.admit(program);
    expect((await tunnel(home, own)).status).toBe(200);
    expect((await tunnel(DONE, own)).status).toBe(200);
    expect((await tunnel(home, own)).status).toBe(407);
    expect((await tunnel(DONE, 'a guess')).status).toBe(407);
    expect((await tunnel(home)).status).toBe(200);

    // One that was killed could not say that it was done.
    const { pass: killed } = await courier.admit(program);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 25 * 3_600_000 });
    try {
      expect((await tunnel(home, killed)).status).toBe(407);
    } finally {
      vi.useRealTimers();
    }
    ({ pass, certificate: trusted } = await courier.admit(program));

    const { pass: gone } = await courier.admit({ ...program, agent: 'gone' });
    expect((await tunnel(home, gone)).status).toBe(403);
  });

  it('gets them put in on the way out, and never sees one', async () => {
    const { headers, body, method } = await echo('/pay', {
      headers: { authorization: 'Bearer [secret: shop]' },
      body: 'Bearer [secret: shop]',
    });
    // The site repeats what it got, so this name was the key when it arrived.
    expect(headers.authorization).toBe('Bearer [secret: shop]');
    expect({ method, body }).toEqual({ method: 'POST', body: 'Bearer [secret: shop]' });
    expect(used).toHaveBeenCalledExactlyOnceWith(program, 'shop', `localhost:${port}`);
  });

  it('really sends the key, in a header, an address or a packed login', async () => {
    const seen: IncomingMessage[] = [];
    const site = createSite(
      { SNICallback: (_, done) => done(null, real.for('localhost')) },
      (request, response) => {
        seen.push(request);
        response.end();
      },
    ).listen(0, '127.0.0.1');
    await once(site, 'listening');
    closers.push(() => void site.close().closeAllConnections());
    const before = port;
    port = portOf(site);
    secrets[0]?.sites.push(`localhost:${port}`);
    try {
      const packed = Buffer.from('[secret: shop]:').toString('base64');
      await send('/a?key=%5Bsecret%3A+shop%5D&b=[secret:%20shop]', {
        headers: { authorization: `Basic ${packed}`, 'x-key': '[secret: shop]', host: 'evil.com' },
      });
      expect(seen[0]?.url).toBe(`/a?key=${key}&b=${key}`);
      expect(seen[0]?.headers).toMatchObject({
        authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`,
        'x-key': key,
        host: `localhost:${port}`,
      });
    } finally {
      port = before;
    }
  });

  it('hears why a key can not be used, and what to do', async () => {
    for (const [name, status, says] of [
      ['login', 403, 'login is a login. Only keys can be used here.\nNext: matcha ask secret'],
      [
        'elsewhere',
        403,
        'elsewhere may only be used on example.com, over https.\nNext: matcha ask',
      ],
      ['nope', 403, 'There is no secret called nope here.\nNext: matcha secrets'],
    ] as const) {
      const answer = await send('/', { headers: { authorization: `Bearer [secret: ${name}]` } });
      expect(answer.statusCode).toBe(status);
      expect(await text(answer)).toContain(`Matcha: ${says}`);
    }
  });

  it('never gets a key back, also when it is packed or comes in halves', async () => {
    expect(await text(await send('/packed'))).toBe('[secret: shop]');
    expect(await text(await send('/halves'))).toBe('so it is [secret: shop], and that is é');
  });

  it('gets an answer as it comes in', async () => {
    const answer = await send('/slowly');
    const [first] = await once(answer, 'data');
    expect(String(first)).toBe('data: first\n\n');
    answer.destroy();
  });

  it('talks to other sites without anyone in between', async () => {
    const { socket } = await tunnel(`127.0.0.1:${port}`);
    const secure = open({ socket, servername: 'localhost', ca: real.certificate });
    await once(secure, 'secureConnect');
    expect(secure.authorized).toBe(true);
    secure.destroy();
    // Port 1 is never used, so nobody answers there.
    expect((await tunnel('127.0.0.1:1')).status).toBe(502);
  });

  it('needs its pass, and can not reach private addresses unless the owner says so', async () => {
    expect((await tunnel(`localhost:${port}`, 'a guess')).status).toBe(407);
    const strict = new LocalCourier({ secrets: async () => secrets, used, allowPrivate: false });
    const server = createServer().on('connect', (...all) => void strict.connect(...all));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    closers.push(() => void server.close().closeAllConnections());
    const before = door;
    door = portOf(server);
    const own = await strict.admit(program);
    expect((await tunnel(`localhost:${port}`, own.pass)).status).toBe(403);
    door = before;
  });
});

describe('the certificates', () => {
  it('are only good for one program, and one host each', () => {
    const [one, two] = [new Authority(), new Authority()].map(
      ({ certificate }) => new X509Certificate(certificate),
    );
    expect(one?.ca).toBe(true);
    expect(one?.checkIssued(one)).toBe(true);
    expect(one?.fingerprint).not.toBe(two?.fingerprint);
  });
});
