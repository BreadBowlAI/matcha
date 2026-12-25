import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { connect } from '@matcha/client';
import { startTestSite, type TestSite } from '@matcha/testkit';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const main = resolve(import.meta.dirname, '../src/main.ts');
const password = 'correct horse';

/** Uses the real `matcha` command, a real browser, and a real MCP client. */
describe('matcha, from end to end', () => {
  let home: string;
  let site: TestSite;
  let server: ChildProcess;
  let url: string;
  let key: string;
  let readOnlyKey: string;
  let output = '';
  const servers: ChildProcess[] = [];

  const start = (args: string[], input?: string) => {
    const child = spawn(process.execPath, [main, ...args], {
      env: {
        ...process.env,
        MATCHA_HOME: home,
        MATCHA_PASSPHRASE: 'a good passphrase',
        MATCHA_ALLOW_PRIVATE_NETWORK: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.end(input);
    return child;
  };
  const run = (args: string[], input?: string) =>
    new Promise<string>((resolve, reject) => {
      const child = start(args, input);
      let [out, err] = ['', ''];
      child.stdout.on('data', (chunk) => (out += chunk));
      child.stderr.on('data', (chunk) => (err += chunk));
      child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err))));
    });
  const serve = async () => {
    output = '';
    server = start(['serve', '--port', '0']);
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      const listen = (chunk: Buffer) => {
        output += chunk;
        const address = /HTTP {2}(http:\S+)\/v1\//.exec(output)?.[1];
        if (address) {
          url = address;
          resolve();
        }
      };
      server.stdout?.on('data', listen);
      server.stderr?.on('data', listen);
      server.on('close', (code) => reject(new Error(`matcha stopped (${code}): ${output}`)));
    });
  };
  const stop = () =>
    new Promise<void>((resolve) => {
      server.on('close', () => resolve());
      server.kill('SIGTERM');
    });

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'matcha-e2e-'));
    site = await startTestSite();
    await run(['env', 'create', 'work']);
    await run(['vault', 'add', 'site', '--env', 'work', '--site', site.host], `${password}\n`);
    key = await run(['key', 'create', 'tester', '--env', 'work']);
    readOnlyKey = await run(['key', 'create', 'reader', '--env', 'work', '--read-only']);
    await mkdir(join(home, 'sheets', site.host), { recursive: true });
    await writeFile(
      join(home, 'sheets', site.host, `${site.host}.yaml`),
      JSON.stringify({
        version: 1,
        site: site.host,
        shortcuts: {
          find_people: {
            about: 'Find people by name',
            kind: 'read',
            inputs: { name: { about: 'A name' } },
            ways: [
              {
                via: 'request',
                get: '/gone?q={name}',
                read: { from: 'json', rows: 'results', fields: { name: 'name' } },
              },
              {
                via: 'page',
                open: '/app?q={name}',
                read: { from: 'html', rows: '.hit', fields: { name: 'a' } },
              },
            ],
          },
        },
      }),
    );
    await serve();
  });

  afterAll(async () => {
    for (server of servers) if (server.exitCode === null) await stop();
    await site?.close();
    if (home) await rm(home, { recursive: true, force: true });
  });

  it('signs in without the agent seeing the password, and stays signed in', async () => {
    const everything: unknown[] = [];
    const call = async (name: string, request: object) => {
      const client = connect({ url, key });
      const answer = await client.call(name as 'tab.observe', request as never);
      everything.push(answer);
      return answer;
    };
    await call('env.open', { env: 'work' });
    const { tab } = await call('tab.open', { env: 'work', url: `${site.origin}/login` });
    const { page } = await call('tab.observe', { env: 'work', tab });
    const ref = (label: string) =>
      new RegExp(`(?:textbox|button) "${label}".*?\\[ref=(\\w+)\\]`).exec(page)?.[1] ?? 'missing';
    await call('vault.fill', { env: 'work', tab, ref: ref('Password'), secret: 'site' });
    await call('tab.observe', { env: 'work', tab });
    const action = { do: 'click', ref: ref('Sign in') };
    expect(await call('tab.act', { env: 'work', tab, action })).toMatchObject({
      title: 'Your account',
    });

    await stop();
    await serve();
    const reopened = await connect({ url, key }).call('env.open', { env: 'work' });
    expect(reopened.tabs).toMatchObject([{ title: 'Your account' }]);

    expect(JSON.stringify(everything)).toContain('[secret: site]');
    expect(JSON.stringify(everything)).not.toContain(password);
    expect(await readFile(join(home, 'timeline.jsonl'), 'utf8')).not.toContain(password);
  });

  it('works for an MCP client, including falling back when a shortcut breaks', async () => {
    const client = new Client({ name: 'test', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    });
    await client.connect(transport as Parameters<typeof client.connect>[0]);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toContain('tab_observe');

    const call = async (name: string, args: object) => {
      const result = await client.callTool({ name, arguments: { ...args } });
      const [first] = result.content as { text: string }[];
      return { isError: result.isError ?? false, data: JSON.parse(first?.text ?? 'null') };
    };
    await call('env_open', { env: 'work' });
    const found = await call('shortcut_find', { site: site.host });
    expect(found.data.shortcuts).toMatchObject([{ name: 'find_people' }]);
    const people = { env: 'work', site: site.host, name: 'find_people', inputs: { name: 'jan' } };
    expect((await call('shortcut_run', people)).data).toMatchObject({
      status: 'complete',
      rows: [{ name: 'Jane Doe' }, { name: 'Janet Roe' }],
      used: 'page',
      tried: [{ way: 'request' }],
    });
    expect(await call('tab_observe', { env: 'work', tab: 't99' })).toMatchObject({
      isError: true,
      data: { error: { code: 'NOT_FOUND' } },
    });
    await client.close();
  });

  it('turns away strangers, other websites, and read-only keys that try to act', async () => {
    const send = (headers: Record<string, string>, path = '/v1/env.list') =>
      fetch(new URL(path, url), { method: 'POST', headers, body: '{}' }).then((r) => r.status);
    expect(await send({})).toBe(401);
    expect(await send({ authorization: 'Bearer matcha_wrong' })).toBe(401);
    expect(await send({ authorization: `Bearer ${key}` })).toBe(200);
    expect(await send({ authorization: `Bearer ${key}`, origin: 'https://evil.test' })).toBe(403);
    expect(await send({}, '/mcp')).toBe(401);
    const reader = connect({ url, key: readOnlyKey });
    const action = { do: 'press', key: 'Enter' } as const;
    await expect(reader.call('tab.act', { env: 'work', tab: 't1', action })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
  });

  it('says when an environment is already open somewhere else', async () => {
    await connect({ url, key }).call('env.open', { env: 'work' });
    const first = { server, url };
    await serve();
    await expect(connect({ url, key }).call('env.open', { env: 'work' })).rejects.toMatchObject({
      code: 'ENV_BUSY',
    });
    await stop();
    ({ server, url } = first);
  });
});
