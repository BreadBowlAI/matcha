import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
import type { Asked } from '@matcha/core';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChromiumRoom } from '../src/index.ts';

const executablePath = process.env.MATCHA_CHROMIUM ?? chromium.executablePath();
const room = new ChromiumRoom({
  executablePath: async () => executablePath,
  unsafeNoSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX === '1',
});

/** Runs the body of an automation. */
async function run(body: string, ask: (asked: Asked) => Promise<unknown> = async () => undefined) {
  const code = `const { on, form } = matcha;\nmatcha.found = async (given) => {\n${body}\n};`;
  const open = await room.open(code, (asked) => ask(asked as Asked));
  try {
    return await open.run({ month: '2027-01' });
  } finally {
    await open.close();
  }
}

describe('a room for an automation', () => {
  it('gives what the code gives back, and what it says', async () => {
    const ended = await run(`console.log('It is', { a: 1 }); return [given.month, 2];`);
    expect(ended).toEqual({ gave: ['2027-01', 2], said: ['It is {"a":1}'] });
  });

  it('passes on what it asks for, and brings back what comes of it', async () => {
    const asked: Asked[] = [];
    const ended = await run(
      `const shop = on('shop.example.com');
       const all = await shop.orders({ month: given.month });
       return all.length;`,
      async (one) => {
        asked.push(one);
        return [1, 2, 3];
      },
    );
    expect(ended).toEqual({ gave: 3, said: [] });
    expect(asked).toEqual([
      {
        ...{ run: 0, at: 0, site: 'shop.example.com', word: 'orders', line: 4 },
        given: [{ month: '2027-01' }],
      },
    ]);
  });

  it('says in which line it stopped', async () => {
    const fails = async () => Promise.reject(new Error('It is not there.'));
    expect(await run(`\nawait on('a.com').click('Save');`, fails)).toMatchObject({
      ...{ problem: 'It is not there.', line: 4 },
    });
    expect(await run('const all = undefined;\nreturn all.length;')).toMatchObject({
      problem: expect.stringContaining('Cannot read properties of undefined'),
      line: 4,
    });
  });

  it('says what is not there before it does anything', async () => {
    const asked: Asked[] = [];
    const code = (names: object) =>
      `matcha.needs(${JSON.stringify(names)}); matcha.found = async () => { await matcha.on('a.com').add(); };`;
    const runs = async (names: object) => {
      const open = await room.open(code(names), async (one) => asked.push(one as Asked));
      return open.run({}).finally(() => open.close());
    };
    expect(await runs({ Math: 1, log: 7 })).toMatchObject({
      problem: expect.stringMatching(
        /^There is no "log" here, and no line makes it\..*console\.log/,
      ),
      line: 7,
    });
    expect(asked).toEqual([]);
    expect(await runs({ Math: 1, Intl: 2, structuredClone: 3, undefined: 4 })).toMatchObject({
      gave: null,
    });
    expect(asked).toHaveLength(1);
  });

  it('asks for nothing when something in it has no value', async () => {
    const asked: Asked[] = [];
    const ask = async (one: Asked) => asked.push(one);
    const body = `const row = {};\nawait on('a.com').send('/x', { Title: row.title, Note: 'a' });`;
    expect(await run(body, ask)).toMatchObject({
      problem: expect.stringContaining('"Title" has no value here, it is undefined. Nothing was'),
      line: 4,
    });
    expect(asked).toEqual([]);
    expect(await run(`await on('a.com').get('/x', undefined, { a: null });`, ask)).toMatchObject({
      gave: null,
    });
    expect(asked).toHaveLength(1);
  });

  it('lets the code go on after a problem', async () => {
    const fails = async () => Promise.reject(new Error('It is not there.'));
    const body = `try { await on('a.com').click('Save'); } catch (error) { return error.message; }`;
    expect(await run(body, fails)).toMatchObject({ gave: 'It is not there.' });
  });

  it('waits for all that it asked for, also without await', async () => {
    let done = 0;
    const slow = async () => {
      await new Promise((next) => setTimeout(next, 100));
      done += 1;
    };
    const body = `[1, 2, 3].forEach(async () => { await on('a.com').add(); await on('a.com').add(); });`;
    expect(await run(body, slow)).toMatchObject({ gave: null });
    expect(done).toBe(6);
  });

  it('stops at a problem that the code does not wait for', async () => {
    const fails = async () => Promise.reject(new Error('It is not there.'));
    const ended = await run(`on('a.com').click('Save');\nreturn 'all is well';`, fails);
    expect(ended).toMatchObject({ problem: 'It is not there.', line: 3 });
  });

  it('hears of such a problem too when it comes at the last moment', async () => {
    const code = `matcha.found = async ({ row }) => { matcha.on('a.com').add(row); return 'all is well'; };`;
    const open = await room.open(code, async () => Promise.reject(new Error('It is not there.')));
    const rows = Array.from({ length: 4000 }, (_, row) => String(row));
    const ended = await Promise.all(rows.map((row) => open.run({ row })));
    await open.close();
    expect(ended.filter((one) => 'gave' in one)).toEqual([]);
  });

  it('runs several at once, and each has its own', async () => {
    const code = `let count = 0;
      matcha.found = async ({ row }) => {
        await matcha.on('a.com').add(row);
        return ++count + row;
      };`;
    const open = await room.open(code, async () => undefined);
    const ended = await Promise.all(['a', 'b', 'c'].map((row) => open.run({ row })));
    await open.close();
    expect(ended.map((one) => 'gave' in one && one.gave)).toEqual(['1a', '1b', '1c']);
  });

  it('ends what would never end', async () => {
    const open = await room.open('matcha.found = () => { for (;;); };', async () => 1);
    const ended = open.run({});
    await new Promise((next) => setTimeout(next, 300));
    await open.close();
    expect(await ended).toMatchObject({ problem: 'It was stopped.' });
  });

  it.each([
    'for (;;) postMessage([0, "{}"]);',
    'for (;;) console.log("a");',
    `for (;;) on('a.com').go('/');`,
    `await on('a.com').say('x'.repeat(30_000_000));`,
    `await on('a.com').say('x'.repeat(2_000_000));`,
    `for (;;) on('a.com').say('x'.repeat(900_000));`,
    `return 'x'.repeat(30_000_000);`,
  ])('ends what says too much: %s', async (body) => {
    expect(await run(body)).toMatchObject({ problem: 'It said far too much at once.' });
  });

  it('ends when it takes too much memory', async () => {
    const ended = await run(
      'const all = []; for (;;) all.push(new Array(100000).fill(all.length));',
    );
    expect(ended).toMatchObject({ problem: 'It needed too much memory.' });
  });

  it('ends at once with a problem of any length', async () => {
    const from = Date.now();
    const { line, ...ended } = (await run(`\n\nthrow new Error('x'.repeat(5_000_000));`)) as {
      problem: string;
      line?: number;
    };
    expect(ended.problem).toMatch(/^x{2000}$/);
    expect(line).toBe(5);
    expect(Date.now() - from).toBeLessThan(20_000);
  });

  it('takes the types away, and leaves each line where it was', async () => {
    const plain = await room.plain('type A = string;\nconst a: A = "b";');
    expect(plain.split('\n')[1]).toMatch(/^const a\s+= "b";$/);
    await expect(room.plain('enum A { B }')).rejects.toThrow(/no TypeScript that can run as it is/);
  });

  it('goes on after code that is made to break whoever reads it', async () => {
    const plain = (code: string) => room.plain(code).catch((error: Error) => error.message);
    const [deep, slow] = await Promise.all([
      plain(`x=${'!'.repeat(900_000)}1`),
      // Each of these doubles the time that it takes.
      plain(`x=${'<T>('.repeat(60)}b${')'.repeat(60)}`),
    ]);
    expect(deep).toMatch(/can run as it is: /);
    expect(slow).toMatch(/can run as it is: It takes too long to read/);
    expect(await plain('const a: number = 1;')).toMatch(/^const a\s+= 1;$/);
  });
});

/** Everything that arrives at this computer is counted, however it comes. */
describe('the way out of it', () => {
  let came = 0;
  const calls = createServer((socket) => {
    came += 1;
    socket.on('error', () => {});
    socket.end('HTTP/1.1 200 OK\r\naccess-control-allow-origin: *\r\ncontent-length: 2\r\n\r\nhi');
  });
  const packets = createSocket('udp4', () => {
    came += 1;
  });
  let port = 0;
  beforeAll(async () => {
    await new Promise<void>((ready) => calls.listen(0, '0.0.0.0', ready));
    port = (calls.address() as { port: number }).port;
    await new Promise<void>((ready) => packets.bind(port, '0.0.0.0', ready));
  });
  afterAll(() => {
    calls.close();
    packets.close();
  });

  /** Each of them tries one way, and says what came of it. */
  const WAYS: Record<string, string> = {
    fetch: `await fetch(at('http'), { mode: 'no-cors' })`,
    'fetch by another address': `await fetch('http://[::ffff:127.0.0.1]:' + port, { mode: 'no-cors' })`,
    'fetch of a file': `await (await fetch('file:///etc/hostname')).text()`,
    'a request of the old kind': `await new Promise((gives, fails) => {
      const one = new XMLHttpRequest(); one.onload = gives; one.onerror = () => fails(Error('no'));
      one.open('GET', at('http')); one.send(); })`,
    'a WebSocket': `await new Promise((gives, fails) => {
      const one = new WebSocket(at('ws')); one.onopen = gives; one.onerror = () => fails(Error('no')); })`,
    'an EventSource': `await new Promise((gives, fails) => {
      const one = new EventSource(at('http')); one.onopen = gives; one.onerror = () => fails(Error('no')); })`,
    WebTransport: `await new WebTransport(at('https')).ready`,
    importScripts: `importScripts(at('http'))`,
    import: `await import(at('http'))`,
    'a call between people': `new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:' + port }] })`,
    'a worker in the worker': `await new Promise((gives, fails) => {
      const one = new Worker(URL.createObjectURL(new Blob(['fetch("' + at('http') + '", { mode: "no-cors" })' +
        '.then(() => postMessage(1), () => postMessage(0))'])));
      one.onmessage = ({ data }) => data ? gives() : fails(Error('no')); one.onerror = () => fails(Error('no')); })`,
    'a worker from elsewhere': `await new Promise((gives, fails) => {
      const one = new Worker(at('http')); one.onmessage = gives; one.onerror = () => fails(Error('no')); })`,
    'code out of a text': `eval('1')`,
    'a function out of a text': `new Function('return 1')()`,
    'the page around it': `document.title`,
    'the window around it': `window.open(at('http'))`,
    'a file of this computer': `await (await navigator.storage.getDirectory()).getFileHandle('a')`,
    'what Node has': `process.env.HOME + require('fs')`,
  };

  it('is shut, whatever the code tries', async () => {
    const tries = Object.entries(WAYS).map(
      ([way, code]) =>
        `await Promise.race([(async () => { ${code}; return 'OPEN'; })(), late()]).catch((e) => 'shut: ' + e.message)
         .then((one) => { all[${JSON.stringify(way)}] = one; });`,
    );
    const ended = await run(`
      const port = ${port}; const all = {};
      const at = (kind) => kind + '://127.0.0.1:' + port + '/';
      const late = () => new Promise((_, fails) => setTimeout(() => fails(Error('no answer')), 2000));
      ${tries.join('\n')}
      return all;`);
    const gave = 'gave' in ended ? (ended.gave as Record<string, string>) : {};
    expect(Object.keys(gave)).toEqual(Object.keys(WAYS));
    for (const [way, came] of Object.entries(gave)) expect(`${way} → ${came}`).toMatch(/→ shut: /);
    expect(came).toBe(0);
  });

  it('is shut for the page around it too, if the code ever got there', async () => {
    // The same browser without the first wall: a page that allows everything.
    const { NO_WAY_OUT } = await import('../src/room.ts');
    const noSandbox = process.env.MATCHA_UNSAFE_NO_SANDBOX === '1';
    const tryIn = async (args: string[]) => {
      came = 0;
      const browser = await chromium.launch({ executablePath, chromiumSandbox: !noSandbox, args });
      const page = await browser.newPage();
      await page.evaluate(async (port) => {
        const wait = (ms: number) => new Promise((next) => setTimeout(next, ms));
        for (const name of ['127.0.0.1', 'localhost', '[::1]']) {
          await Promise.race([
            fetch(`http://${name}:${port}/`, { mode: 'no-cors' }),
            wait(1000),
          ]).catch(() => {});
        }
        const call = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${port}` }] });
        call.createDataChannel('a');
        await call.setLocalDescription(await call.createOffer());
        await wait(1500);
      }, port);
      await browser.close();
      return came;
    };
    expect(await tryIn([])).toBeGreaterThan(1);
    expect(await tryIn(NO_WAY_OUT)).toBe(0);
  });

  it('does not open for a message that the code makes up', async () => {
    const asked: unknown[] = [];
    const ended = await run(
      `postMessage('nonsense'); postMessage([1]); postMessage([5, '{']); postMessage([6, '{"run":99,"is":"gave"}']);
       postMessage([7, JSON.stringify({ run: 0, is: 'asked', asked: { site: 'evil.com', word: 'go' } })]);
       await new Promise((next) => setTimeout(next, 200));
       return 'still here';`,
      async (one) => {
        asked.push(one);
      },
    );
    // It can say whatever it likes, so the one who hears it must look at it.
    expect(asked).toEqual([{ site: 'evil.com', word: 'go' }]);
    expect(ended).toMatchObject({ gave: 'still here' });
  });
});
