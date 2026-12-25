import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startTestSite, type TestSite } from '@matcha/testkit';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { type Browser, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const main = resolve(import.meta.dirname, '../src/main.ts');
const password = 'correct horse';
const code = 'green tea';

/**
 * An agent and a person, using the real thing: the real `matcha` command, a real browser
 * for the agent, and another one for the person. Each test carries on from the one before.
 */
describe('matcha, from end to end', () => {
  let home: string;
  let site: TestSite;
  let person: Browser;
  /** Everything the agent was ever told. */
  let heard = '';

  const run = (args: string[], options: { input?: string; env?: object; command?: string } = {}) =>
    new Promise<{ code: number; out: string; err: string }>((done) => {
      const env = {
        ...process.env,
        MATCHA_HOME: home,
        MATCHA_ALLOW_PRIVATE_NETWORK: '1',
        ...options.env,
      };
      const child = execFile(
        process.execPath,
        [options.command ?? main, ...args],
        { env },
        (error, out, err) => {
          heard += out + err;
          done({ code: Number(error?.code ?? 0), out: out.trim(), err: err.trim() });
        },
      );
      child.stdin?.end(options.input);
    });
  /** Runs a command the way an agent types it, and expects it to work. */
  const matcha = async (...args: string[]) => {
    const { code, out, err } = await run(args);
    expect(err, args.join(' ')).toBe('');
    expect(code).toBe(0);
    return out;
  };
  const refOf = (page: string, label: string) => {
    const line = page
      .split('\n')
      .find((text) => /textbox|button/.test(text) && text.includes(label));
    return /\[(e\d+)\]/.exec(line ?? '')?.[1] ?? `no ref for ${label} in ${page}`;
  };
  const here = async () =>
    JSON.parse(await readFile(join(home, 'here.json'), 'utf8')) as { url: string; key: string };
  /** The person opens the link they were sent, and gives their code. */
  const visit = async (asked: string): Promise<Page> => {
    const page = await person.newPage();
    await page.goto(/http\S+/.exec(asked)?.[0] ?? '');
    await page.getByLabel('Your code').fill(code);
    await page.getByRole('button', { name: 'Open' }).click();
    return page;
  };
  const askOf = (asked: string) => /matcha answer (\w+)/.exec(asked)?.[1] ?? '';

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'matcha-e2e-'));
    [site, person] = await Promise.all([
      startTestSite(),
      chromium.launch({
        ...(process.env.MATCHA_CHROMIUM
          ? { executablePath: process.env.MATCHA_CHROMIUM }
          : { channel: 'chromium' }),
        chromiumSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX !== '1',
      }),
    ]);
  });

  afterAll(async () => {
    await run(['stop']);
    await Promise.all([site?.close(), person?.close()]);
    if (home) await rm(home, { recursive: true, force: true });
  });

  it('starts by itself, only once, even when many commands come at the same time', async () => {
    const opened = await Promise.all(
      ['/', '/list', '/search', '/later'].map((path) => matcha('open', `${site.origin}${path}`)),
    );
    expect(opened.map((text) => text.slice(0, 2)).sort()).toEqual(['t1', 't2', 't3', 't4']);
    for (const tab of ['t1', 't2', 't3', 't4']) await matcha('close', tab);
    const log = await readFile(join(home, 'matcha.log'), 'utf8');
    expect(log.match(/Matcha is ready/g)).toHaveLength(1);
  });

  it('gets a login from the person, and signs in without seeing it', async () => {
    const asked = await matcha(
      ...['ask', 'secret', 'Your login for the test site', '--name', 'site', '--site', site.host],
    );
    expect(await matcha('answer', askOf(asked), '--seconds', '0')).toContain('No answer yet');
    const page = await visit(asked);
    await expect.poll(() => page.getByRole('heading').innerText()).toContain('Your login');
    await page.getByLabel('User name or email').fill('sam');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Save' }).click();
    expect(await matcha('answer', askOf(asked))).toBe('They saved site (user name: sam).');
    await page.getByText('Saved. The agent can carry on.').waitFor();
    await page.close();
    expect(await matcha('secrets')).toBe(`site  login  for ${site.host}  user name: sam`);

    const form = await matcha('open', `${site.origin}/login`);
    const [user, field] = [refOf(form, 'Username'), refOf(form, 'Password')];
    const filled = await matcha('fill', 't5', field, 'site', '--user', user);
    expect(filled).toContain('+ textbox "Username"');
    expect(filled).toContain('[secret: site]');
    const done = await matcha('click', 't5', refOf(form, 'Sign in'), '--why', 'Signing in');
    expect(done).toContain(`t5  Your account  ${site.origin}/account`);
    expect(done).toContain('Welcome back');
  });

  it('is still signed in after a restart, in the same tab', async () => {
    expect(await matcha('stop')).toBe('Saved and stopped.');
    expect(await matcha('stop')).toBe('Matcha is not running here.');
    expect(await matcha('look', 't5')).toContain('Welcome back');
    expect(await matcha('status')).toContain(`t5  Your account  ${site.origin}/account`);
    expect(await matcha('log')).toMatch(/agent: click t5 e\d+ button "Sign in" \(Signing in\)/);
  });

  it('hands a tab to the person, and leaves it alone meanwhile', async () => {
    const form = await matcha('open', `${site.origin}/login`);
    await matcha('click', 't6', refOf(form, 'Username'));
    const asked = await matcha('ask', 'help', 'Type your name', '--tab', 't6');
    const page = await visit(asked);
    const screen = page.getByAltText('The page, live. Click it, then type.');
    await expect.poll(() => screen.evaluate((image) => image.naturalWidth)).toBeGreaterThan(1000);

    const busy = await run(['click', 't6', refOf(form, 'Sign in')]);
    expect(busy).toMatchObject({
      code: 1,
      err: `A person is using this tab right now.\nNext: matcha answer ${askOf(asked)}`,
    });
    expect(await matcha('answer', askOf(asked), '--seconds', '0')).toContain('on it right now');

    await screen.focus();
    await page.keyboard.type('Sam');
    await page.keyboard.press('Tab');
    await page.keyboard.type(password);
    await page.getByLabel(/Tell the agent something/).fill('All filled in');
    await page.getByRole('button', { name: 'Done' }).click();
    expect(await matcha('answer', askOf(asked))).toBe('They are done.\nThey wrote: All filled in');
    await page.close();
    const filled = await matcha('look', 't6');
    expect(filled).toMatch(/textbox "Username".*: Sam/);
    expect(filled).toContain('[secret: site]');
  });

  it('writes a shortcut from what it found, and runs it', async () => {
    expect(await matcha('open', `${site.origin}/app?q=jan`)).toContain('Janet Roe');
    const [request = ''] = (await matcha('network', 't7', '--find', '/api/')).split(' ');
    expect(await matcha('network', 't7', request)).toContain('"results":[{"name":"Jane Doe"}');
    const read = 'read: { from: json, rows: results, fields: { name: name } }';
    const sheet = `
version: 1
site: ${site.host}
shortcuts:
  find_people:
    about: Find people by name
    kind: read
    inputs: { name: { about: A name } }
    ways:
      - { via: request, get: '/gone?q={name}', ${read} }
      - { via: page, open: '/app?q={name}', read: { from: html, rows: .hit, fields: { name: a } } }
`;
    const file = join(home, 'my.yaml');
    await writeFile(file, sheet);
    const howToRun = `matcha run ${site.host} find_people name="<A name>"`;
    expect(await matcha('shortcuts', 'save', file)).toContain(howToRun);
    expect(await matcha('shortcuts', site.host)).toContain(howToRun);
    expect(await run(['shortcuts', 'save', '-'], { input: 'site: nope' })).toMatchObject({
      code: 1,
    });
    const found = await matcha('run', site.host, 'find_people', 'name=jan');
    expect(found).toMatch(/^1\. name: Jane Doe\n2\. name: Janet Roe\n2 rows\.\n! request did not/);
  });

  it('gives exact data with --json, and useful errors', async () => {
    expect(JSON.parse(await matcha('status', '--json')).environments).toMatchObject([
      { env: 'main', open: true },
    ]);
    expect(await run(['look', 't99'])).toMatchObject({
      code: 1,
      err: 'There is no tab t99.\nNext: matcha status',
    });
    const { err } = await run(['look', 't99', '--json']);
    expect(JSON.parse(err)).toMatchObject({ error: { code: 'NOT_FOUND', next: 'status' } });
    expect(await run(['clikc', 't1'])).toMatchObject({ code: 2 });
    const strange = await run(['look', 't1', '--env', 'other']);
    expect(strange.err).toContain('Next: matcha env new other');
  });

  it('works through a link to the command, and when nobody reads all of it', async () => {
    const link = join(home, 'matcha');
    await symlink(main, link);
    expect(await run(['docs', 'secrets'], { command: link })).toMatchObject({
      code: 0,
      out: expect.stringContaining('## Secrets'),
    });
    const child = spawn('sh', ['-c', `"${process.execPath}" "${main}" docs | head -1`]);
    let err = '';
    child.stderr.on('data', (chunk) => (err += chunk));
    await new Promise((done) => child.on('close', done));
    expect(err).toBe('');
  });

  it('works for an agent that has MCP and no command line', async () => {
    const { url, key } = await here();
    const client = new Client({ name: 'test', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    });
    await client.connect(transport as Parameters<typeof client.connect>[0]);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toContain('secret_new');
    const call = async (name: string, args: object) => {
      const result = await client.callTool({ name, arguments: { ...args } });
      const [first] = result.content as { text: string }[];
      heard += first?.text;
      return { isError: result.isError ?? false, data: JSON.parse(first?.text ?? 'null') };
    };
    expect((await call('look', { tab: 't5' })).data).toMatchObject({ title: 'Your account' });
    expect(await call('look', { tab: 't99' })).toMatchObject({
      isError: true,
      data: { error: { code: 'NOT_FOUND', next: 'status' } },
    });
    await client.close();
  });

  it('turns away strangers, other websites, and read-only keys that try to act', async () => {
    const { url, key } = await here();
    const send = (path: string, headers: Record<string, string> = {}, body = '{}') =>
      fetch(new URL(path, url), { method: 'POST', headers, body }).then((r) => r.status);
    const authorization = `Bearer ${key}`;
    expect(await send('/v1/status')).toBe(401);
    expect(await send('/mcp')).toBe(401);
    expect(await send('/v1/status', { authorization: 'Bearer matcha_wrong' })).toBe(401);
    expect(await send('/v1/status', { authorization })).toBe(200);
    expect(await send('/v1/status', { authorization, origin: url })).toBe(403);
    const link = /\/ask\/\w+/.exec(await matcha('ask', 'yes', 'Shall I?'))?.[0] ?? '';
    expect(await send(`${link}/hello`, { origin: 'https://evil.test' })).toBe(403);
    expect(await send(`${link}/hello`, { origin: url })).toBe(200);
    expect(await send(`${link}/see`)).toBe(403);

    const reader = { MATCHA_URL: url, MATCHA_KEY: '' };
    const made = await run(['key', 'new', 'reader', '--read-only']);
    reader.MATCHA_KEY = made.out;
    expect(await run(['look', 't5'], { env: reader })).toMatchObject({ code: 0 });
    expect(await run(['press', 't5', 'Enter'], { env: reader })).toMatchObject({
      code: 1,
      err: 'This key can only read.',
    });
    await matcha('key', 'remove', 'reader');
    expect(await run(['look', 't5'], { env: reader })).toMatchObject({ code: 1 });
  });

  it('says so when a second one is started in the same place', async () => {
    expect(await run(['serve', '--port', '0'])).toMatchObject({
      code: 1,
      err: 'Matcha is already running here.',
    });
  });

  it('never told the agent the password, and never wrote it down', async () => {
    expect(heard).not.toContain(password);
    for (const file of ['log.jsonl', 'matcha.log', 'vault.json', 'person.json']) {
      const text = await readFile(join(home, file), 'utf8');
      expect(text, file).not.toContain(password);
      expect(text, file).not.toContain(code);
    }
  });
});
