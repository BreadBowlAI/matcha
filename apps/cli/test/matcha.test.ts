import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { takeLock } from '@matcha/local';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { version } from '../src/places.js';
import { isNewer } from '../src/update.ts';

const matcha = resolve(import.meta.dirname, '../src/matcha.js');

let home: string;
let server: Server;
/** What the Matcha that seems to be running was sent. */
let asked: { path?: string | undefined; key?: string | undefined; body: string }[];
let answer: (response: ServerResponse) => void;
/** What it says when it is asked who it is. */
let proof: string;
let here: object;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'matcha-door-'));
  asked = [];
  proof = 'really me';
  server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    if (request.url === '/health' && request.headers.authorization === 'Hello you') {
      if (proof !== 'really me') response.setHeader('connection', 'close');
      return response.end(JSON.stringify({ matcha: true, proof, out: 'Trust me' }));
    }
    asked.push({ path: request.url, key: request.headers.authorization, body });
    answer(response);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  here = { url, key: 'abc', pid: process.pid, hello: 'you', proof, version };
  await writeFile(join(home, 'here.json'), JSON.stringify(here));
});

afterEach(async () => {
  server.closeAllConnections();
  server.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

const run = (args: string[], env: object = {}) =>
  new Promise<{ code: number; out: string; err: string }>((done) => {
    const around = { ...process.env, MATCHA_HOME: home, ...env };
    execFile(process.execPath, [matcha, ...args], { env: around }, (error, out, err) =>
      done({ code: Number(error?.code ?? 0), out, err }),
    );
  });

it('hands the words to the Matcha that runs, and prints what it says', async () => {
  answer = (response) => response.end(JSON.stringify({ out: 'tē', err: 'no', code: 3 }));
  expect(await run(['look', 't1', '--find', 'tē'], { MATCHA_ENV: 'job' })).toEqual({
    ...{ code: 3, out: 'tē\n', err: 'no\n' },
  });
  expect(asked).toEqual([
    { path: '/typed', key: 'Bearer abc', body: expect.stringContaining('"--find"') },
  ]);
  expect(JSON.parse(asked[0]?.body ?? '')).toEqual({
    ...{ words: ['look', 't1', '--find', 'tē'], env: 'job' },
  });
});

it('does by itself what only works in its own terminal', async () => {
  answer = (response) => response.end('{}');
  expect(await run(['exec'])).toMatchObject({ code: 2, err: expect.stringMatching(/Which/) });
});

it('leaves the source to git, and knows which version is newer', async () => {
  answer = (response) => response.end('{}');
  expect(await run(['update'])).toMatchObject({ code: 1, err: expect.stringMatching(/with git/) });
  const pairs = [
    ['0.10.0', '0.9.9'],
    ['0.5.1', '0.5.0'],
    ['1.0.0', '0.99.0'],
  ] as const;
  for (const [one, than] of pairs) {
    expect([isNewer(one, than), isNewer(than, one), isNewer(one, one)]).toEqual([
      true,
      false,
      false,
    ]);
  }
});

it('does it by itself when the one that runs is older and knows no typed words', async () => {
  answer = (response) => response.writeHead(404).end('{}');
  expect(await run(['help', 'look'])).toMatchObject({
    code: 0,
    out: expect.stringMatching(/look/),
  });
});

it('says so when another version runs here, and still works', async () => {
  answer = (response) => response.end(JSON.stringify({ out: 'A page', code: 0 }));
  const line = (which: string) =>
    `! ${which} still runs here, and this is ${version}. To switch: matcha stop\n`;
  await writeFile(join(home, 'here.json'), JSON.stringify({ ...here, version: '0.0.9' }));
  expect(await run(['look', 't1'])).toEqual({
    ...{ code: 0, out: 'A page\n', err: line('Matcha 0.0.9') },
  });
  expect(await run(['--version'])).toEqual({
    ...{ code: 0, out: `${version}\n`, err: line('Matcha 0.0.9') },
  });
  // The first ones did not say which version they were.
  await writeFile(join(home, 'here.json'), JSON.stringify({ ...here, version: undefined }));
  expect((await run(['look', 't1'])).err).toBe(line('An older Matcha'));
});

it('never does something twice when the answer is lost', async () => {
  answer = (response) => response.destroy();
  const { code, err } = await run(['click', 't1', 'Pay']);
  expect({ code, asked: asked.length }).toEqual({ code: 1, asked: 1 });
  expect(err).toContain('Look first at what did happen');
});

it('tells nothing to a program that only sits where Matcha was', async () => {
  proof = 'a guess';
  const { out, err } = await run(['stop']);
  expect({ out, err }).toEqual({ out: 'Matcha is not running here.\n', err: '' });
  expect(asked).toEqual([]);
});

it('has stopped when everything is saved, also when its process stays in the list', async () => {
  await rm(join(home, 'here.json'));
  // Like in a container: nobody looks after a process that has ended, so it never goes away.
  const start = '"$0" "$1" serve --port 0 & exec sleep 60';
  const careless = spawn('sh', ['-c', start, process.execPath, matcha], {
    env: { ...process.env, MATCHA_HOME: home, MATCHA_CHROMIUM: process.execPath },
    stdio: 'ignore',
  });
  try {
    await vi.waitFor(() => readFile(join(home, 'here.json')), 10_000);
    expect(await run(['stop'])).toEqual({ code: 0, out: 'Saved and stopped.\n', err: '' });
    expect(await run(['stop'])).toMatchObject({ out: 'Matcha is not running here.\n' });
  } finally {
    careless.kill();
  }
});

it('does not say that everything is saved when it broke off', async () => {
  answer = (response) => response.end('{}');
  const breaks = spawn('sleep', ['60']);
  await writeFile(join(home, 'here.json'), JSON.stringify({ ...here, pid: breaks.pid }));
  const { code, out, err } = await run(['stop']);
  expect({ code, out }).toEqual({ code: 1, out: '' });
  expect(err).toContain('before everything was saved');
});

it('waits for one that another command started, however slow this computer is', async () => {
  answer = (response) => response.end(JSON.stringify({ out: 'main: open', code: 0 }));
  await rm(join(home, 'here.json'));
  const letGo = await takeLock(join(home, 'lock.db'), '');
  const said = run(['status']);
  await sleep(5_000);
  await writeFile(join(home, 'here.json'), JSON.stringify(here));
  // The words go to it as a call, because this command started before it was there.
  expect((await said).err).not.toContain('could not start');
  // One that it starts meanwhile may ask as well, and then hears that there is one already.
  const its = asked.filter(({ body }) => !body.includes('"serve"'));
  expect(its.map(({ path }) => path)).toEqual(['/v1/status']);
  await letGo();
});

it('starts one when the one before it was still saving', async () => {
  await rm(join(home, 'here.json'));
  const letGo = await takeLock(join(home, 'lock.db'), '');
  const said = run(['status'], { MATCHA_CHROMIUM: process.execPath });
  await sleep(1_000);
  await letGo();
  expect(await said).toMatchObject({ code: 0, err: '' });
  expect(await run(['stop'])).toMatchObject({ out: 'Saved and stopped.\n' });
});

// Nothing else says which limits another program has.
it.runIf(process.platform === 'linux')('never writes its memory to the disk', async () => {
  await rm(join(home, 'here.json'));
  const all = ['-c', 'ulimit -S -c "$(ulimit -H -c)"; exec "$0" "$@"', process.execPath, matcha];
  const env = { ...process.env, MATCHA_HOME: home, MATCHA_CHROMIUM: process.execPath };
  await once(spawn('sh', [...all, 'status'], { env, stdio: 'ignore' }), 'exit');
  const { pid } = JSON.parse(await readFile(join(home, 'here.json'), 'utf8')) as { pid: number };
  const limits = await readFile(`/proc/${pid}/limits`, 'utf8');
  expect(await run(['stop'])).toMatchObject({ out: 'Saved and stopped.\n' });
  expect(limits).toMatch(/^Max core file size +0 +0 /m);
});

it('says why it does not start, without waiting', async () => {
  await rm(join(home, 'here.json'));
  const why = 'MATCHA_VAULT_KEY does not hold the key of a vault.';
  const wrong = { MATCHA_VAULT_KEY: '' };
  const itself = await run(['serve', '--port', '0'], wrong);
  expect(itself).toMatchObject({ code: 1, err: expect.stringContaining(why) });
  const from = Date.now();
  const started = await run(['status'], wrong);
  expect(started).toMatchObject({ code: 1, err: expect.stringContaining(why) });
  // It would wait 20 seconds for one that starts. And some computers are slow.
  expect(Date.now() - from).toBeLessThan(10_000);
});
