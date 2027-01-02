import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { type IncomingMessage, request } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { accountId, jane, newKey, REPORT, startTestSite, type TestSite } from '@matcha/testkit';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Authority } from '../../../packages/courier/src/certificates.ts';

/** The command in this repo, or the installed one that you name. */
const main = process.env.MATCHA_COMMAND || resolve(import.meta.dirname, '../src/matcha.js');
const password = 'correct horse';
/** What opens the person's vault. */
const theirs = 'green tea in the morning';
const bankPassword = 'only for my eyes';
const shopKey = 'shop-key-0123456789';

/**
 * An agent and a person, using the real thing: the real `matcha` command, a real browser
 * for the agent, and another one for the person. Each test carries on from the one before.
 */
describe('matcha, from end to end', () => {
  let home: string;
  let site: TestSite;
  let browser: Browser;
  let person: BrowserContext;
  let recovery = '';
  /** Everything the agent was ever told. */
  let heard = '';
  /** Vouches for a fake shop. Keys only go over https. */
  const shops = new Authority();

  const run = (args: string[], options: { input?: string; env?: object; command?: string } = {}) =>
    new Promise<{ code: number; out: string; err: string }>((done) => {
      const env = {
        ...process.env,
        MATCHA_HOME: home,
        MATCHA_ALLOW_PRIVATE_NETWORK: '1',
        MATCHA_NO_UPDATE_CHECK: '1',
        NODE_EXTRA_CA_CERTS: join(home, 'shops.pem'),
        ...options.env,
      };
      // Started as the file itself, because that is how the README puts it on the PATH.
      const child = execFile(options.command ?? main, args, { env }, (error, out, err) => {
        heard += out + err;
        const code = typeof error?.code === 'string' ? 126 : (error?.code ?? 0);
        done({ code, out: out.trim(), err: err.trim() || (code === 126 ? String(error) : '') });
      });
      child.stdin?.end(options.input);
    });
  /** Runs a command the way an agent types it, and expects it to work. */
  const matcha = async (...args: string[]) => {
    const { code, out, err } = await run(args);
    expect(err, args.join(' ')).toBe('');
    expect(code, out).toBe(0);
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
  /** The person opens the link they were sent, and gives their password if it asks for that. */
  const visit = async (asked: string): Promise<Page> => {
    const page = await person.newPage();
    await page.goto(/http\S+/.exec(asked)?.[0] ?? '');
    await page.locator('main:visible').waitFor();
    const field = page.getByLabel('Your password', { exact: true });
    if (await field.isVisible()) {
      await field.fill(theirs);
      await page.getByRole('button', { name: 'Open' }).click();
      await field.waitFor({ state: 'hidden' });
    }
    return page;
  };
  /** What a program that was started with this pass hears when it wants to go to the site. */
  const connects = async (pass: string) => {
    const { hostname, port } = new URL((await here()).url);
    const headers = {
      'proxy-authorization': `Basic ${Buffer.from(`matcha:${pass}`).toString('base64')}`,
    };
    const asked = request({ hostname, port, method: 'CONNECT', path: site.host, headers }).end();
    const [answer, socket] = (await once(asked, 'connect')) as [IncomingMessage, Socket];
    socket.destroy();
    return answer.statusCode;
  };
  const askOf = (asked: string) => /matcha answer (\w+)/.exec(asked)?.[1] ?? '';

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'matcha-e2e-'));
    await writeFile(join(home, 'shops.pem'), shops.certificate);
    [site, browser] = await Promise.all([
      startTestSite(),
      chromium.launch({
        ...(process.env.MATCHA_CHROMIUM
          ? { executablePath: process.env.MATCHA_CHROMIUM }
          : { channel: 'chromium' }),
        chromiumSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX !== '1',
      }),
    ]);
    person = await browser.newContext();
  });

  afterAll(async () => {
    await run(['stop']);
    await Promise.all([site?.close(), browser?.close()]);
    if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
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
    // A script that waits for a yes must not go on without one.
    expect(await run(['answer', askOf(asked), '--seconds', '0'])).toMatchObject({
      ...{ code: 1, out: expect.stringContaining('No answer yet') },
    });
    // The first time, the person picks the password of their vault.
    const page = await visit(asked);
    const pick = async (text: string) => {
      await page.getByLabel('Your new password').fill(text);
      await page.getByRole('button', { name: 'Open' }).click();
    };
    await pick('short');
    await page.getByRole('alert').getByText('Use 10 letters or more').waitFor();
    await pick(theirs);
    await page.getByRole('heading', { name: 'Write this down' }).waitFor();
    recovery = await page.locator('#paper-code').innerText();
    expect(recovery).toMatch(/^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
    await page.getByRole('button', { name: 'I wrote it down' }).click();
    await expect.poll(() => page.getByRole('heading').innerText()).toContain('Your login');
    await page.getByText('The agent can use this, but never see it.').waitFor();
    await page.getByLabel('User name or email').fill('sam');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Save' }).click();
    const line = `site  login with password  for ${site.host}  user name: sam`;
    expect(await matcha('answer', askOf(asked))).toBe(`They saved it. ${line}`);
    await page.getByText('Saved. The agent can carry on.').waitFor();
    await page.close();
    expect(await matcha('secrets')).toBe(line);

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
    const asked = await matcha('ask', 'help', 'Type your name', '--tab', 't6', '--live');
    const page = await visit(asked);
    const screen = page.getByAltText('The page, live. Click it, then type.');
    await expect
      .poll(() => screen.evaluate((image) => (image as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(1000);

    const busy = await run(['click', 't6', refOf(form, 'Sign in')]);
    expect(busy).toMatchObject({
      code: 1,
      err: `A person is using this tab right now.\nNext: matcha answer ${askOf(asked)}`,
    });
    expect(await run(['answer', askOf(asked), '--seconds', '0'])).toMatchObject({
      ...{ code: 1, out: expect.stringContaining('on it right now') },
    });

    await screen.focus();
    await page.keyboard.type('Sam');
    await page.keyboard.press('Tab');
    await page.keyboard.type(password);
    await page.getByLabel(/Tell the agent something/).fill('All filled in');
    await page.getByRole('button', { name: 'Done' }).click();
    expect(await matcha('answer', askOf(asked))).toBe(
      'They are done.\nThey wrote: All filled in\nNext: matcha look t6',
    );
    await page.close();
    const filled = await matcha('look', 't6');
    expect(filled).toMatch(/textbox "Username".*: Sam/);
    expect(filled).toContain('[secret: site]');
  });

  it('sets up an environment for one job, with only what the job needs', async () => {
    const made = await matcha('env', 'new', 'job', '--from', 'main', '--site', site.host);
    expect(made).toContain('Made job. Use it with --env job.');
    expect(made).toMatch(new RegExp(`${site.host}  1 cookie\n.*\n  site  login with password`));
    const account = ['open', `${site.origin}/account`, '--env', 'job'];
    expect(await matcha(...account)).toContain('Welcome back');
    expect(await matcha('env', 'delete', 'job')).toContain('Its secrets are kept');
    expect((await run(account)).err).toContain('There is no environment called job');

    await matcha('env', 'new', 'fresh', '--secret', 'site', '--temporary');
    const env = { MATCHA_ENV: 'fresh' };
    const form = await run(['open', `${site.origin}/login`], { env });
    expect(form.out).toContain('! You have a login for this page: matcha sign-in site t1');
    const done = await run(['sign-in', 'site', 't1'], { env });
    expect(done.err).toBe('');
    expect(done.out).toMatch(
      /^Signed in with user name and password\.\nt1 in fresh {2}Your account/,
    );
    expect((await run(['env', 'show'], { env })).out).toMatch(/signed in with site on \d{4}/);
    expect((await run(['env', 'close'], { env })).out).toContain('thrown away');
    expect(await matcha('status')).not.toContain('fresh');
  });

  it('gets a key off a page, and asks the API with it, without ever seeing it', async () => {
    const page = await matcha('open', `${site.origin}/new-key`);
    const tab = page.slice(0, 2);
    const shown = await matcha('click', tab, refOf(page, 'Make a key'));
    const save = /To save it: matcha (secret save h\d+) <name>/.exec(shown)?.[1]?.split(' ') ?? [];
    // What it saw has no name yet, and says how to get one.
    const early = [`${site.origin}/api/echo`, '--header', 'X-Key: [hidden h1: 20 letters]'];
    expect((await run(['request', ...early])).err).toContain(
      `Next: matcha ${save.join(' ')} <name>`,
    );
    expect(await matcha(...save, 'api')).toContain('[secret: api]');
    const header = 'Authorization: Bearer [secret: api]';
    const asked = await run(
      ['request', `${site.origin}/api/echo`, '--header', header, '--method', 'POST', '--body', '-'],
      { input: '{"name":"Jane"}' },
    );
    expect(asked.out).toMatch(/^200 {2}application\/json/);
    expect(asked.out).toContain('"key":"Bearer [secret: api]"');
    expect(asked.out).toContain('Jane');
    await matcha('close', tab);
  });

  it('shows an id that was hidden by mistake, and writes that down', async () => {
    const page = await matcha('open', `${site.origin}/you`);
    const [, number = ''] = /You are \[hidden (h\d+): 24 letters\]/.exec(page) ?? [];
    expect(page).toContain(`If ${number} is only an id, to see it: matcha show ${number}`);
    expect(await matcha('show', number)).toBe(`${number}  ${accountId}`);
    expect(await matcha('look', page.slice(0, 2))).toContain(`You are ${accountId}`);
    const log = await matcha('log');
    expect(log).toMatch(new RegExp(`show +${number}`));
    expect(log).not.toContain(accountId);
    await matcha('close', page.slice(0, 2));
  });

  it('hides images, emails and phone numbers of a site, and only a person shows them', async () => {
    const people = `${site.origin}/people`;
    const [tab = ''] = (await matcha('open', people)).split(' ');
    expect(await matcha('look', tab)).toContain(jane.email);
    const said = await matcha('censor', site.host, 'image', 'email', 'phone');
    const file = join(home, 'manifests', `${site.host}.ts`);
    expect(said).toContain(`a person takes it out of ${file}, or deletes that file`);
    const hidden = [
      await matcha('look', tab),
      await matcha('status'),
      await matcha('request', `${people}/api`),
      await matcha('screenshot', tab),
    ];
    for (const one of hidden) expect(one).not.toMatch(/jane\.doe@|010-0199|5550100199/);
    expect(hidden[0]).toContain('[hidden: email]');
    expect(hidden[3]).toMatch(/image/);
    const shown = await run(['manifest', 'set', '-'], {
      input: `import { image, site } from 'matcha';
              export default site('${site.host}', { everywhere: [image.hide()] });`,
    });
    expect(shown.code).not.toBe(0);
    expect(shown.err).toContain('Only a person decides that');
    // Which they do like this.
    await rm(file);
    expect(await matcha('look', tab)).toContain(jane.email);
    await matcha('close', tab);
  });

  it('writes down how a site works once, and then does it in one command', async () => {
    const written = await run(['manifest', 'set', '-'], {
      input: `import { click, fill, go, see, site } from 'matcha';
              export default site('${site.host}', {
                shortcuts: {
                  save: [
                    go('/slow-shop'),
                    fill('Your name', '{name}'),
                    fill('Gift', 'on'),
                    fill('Size', '{size}'),
                    click('Save'),
                    see('Saved'),
                  ],
                },
              });`,
    });
    expect(written).toMatchObject({ code: 0, err: '' });
    const names = await matcha('run', site.host);
    expect(names).toContain(`matcha run ${site.host} save name=… size=…`);
    const before = await matcha('status');
    const done = await matcha('run', site.host, 'save', 'name=Ada Lovelace', 'size=Large');
    expect(done).toMatch(/Did: .*Save, see:Saved\.[\s\S]*Saved/);
    // It has its answer, so nothing stays behind.
    expect(await matcha('status')).toBe(before);
    const [tab = ''] = /^t\d+/.exec(await matcha('open', `${site.origin}/list`)) ?? [];
    await matcha('run', tab, 'save', 'name=Ada Lovelace', 'size=Large');
    expect(await matcha('look', tab)).toMatch(/Ada Lovelace[\s\S]*Large/);
    // Whoever opens the site hears of it.
    expect(await matcha('go', tab, '/list')).toContain('Shortcuts here: save.');
    // Once is enough for all pages of it.
    const input = [1, 2, 3].map((at) => `open ${site.origin}/tickets/${at}`).join('\n');
    const { out: three } = await run(['all'], { input });
    expect(three.match(/Shortcuts here: save\./g)).toHaveLength(1);
    expect(three).toContain('=== 3 of 3 done');
    for (const [, one = ''] of three.matchAll(/^(t\d+) {2}/gm)) await matcha('close', one);
    // A mistake is found before anything is done.
    const missing = await run(['run', tab, 'save', 'name=Ada']);
    expect(missing.err).toContain('save needs size');
    expect(await matcha('status')).toContain(`${site.origin}/list`);
    await matcha('close', tab);
    await rm(join(home, 'manifests', `${site.host}.ts`));
  });

  it('finds out where a page has its data from, and asks for that without the page', async () => {
    const opened = await matcha('open', `${site.origin}/data`);
    const [tab = ''] = /^t\d+/.exec(opened) ?? [];
    const where = await matcha('network', tab, '--find', 'Good Omens');
    expect(where).toContain('books[].title: Good Omens');
    const [, step = ''] = /As a step: (get\(.*\))$/m.exec(where) ?? [];
    await matcha('close', tab);
    // It works as it is, and for a table.
    expect(await matcha('do', site.origin, step)).toContain('1. title: Good Omens');
    const table = ['do', site.origin, step.replace('q=omens', 'q={words}'), '--each', '-'];
    const rows = await run(table, { input: 'words\ngood omens\nmort' });
    expect(rows).toMatchObject({ code: 0, err: '' });
    expect(rows.out).toContain('Done: all 2.');
    // As it is, only with a blank in it.
    const written = await run(['manifest', 'set', '-'], {
      input: `import { cookie, get, site } from 'matcha';
              export default site('${site.host}', { shortcuts: { books: [
                ${step.replace('q=omens', 'q={words}')},
              ] } });`,
    });
    expect(written).toMatchObject({ code: 0, err: '' });
    const before = site.seen.length;
    const books = await matcha('run', site.host, 'books', 'words=good omens');
    expect(books).toContain('1. title: Good Omens\n2. title: Mort & more');
    expect(site.seen.slice(before)).toEqual(['GET /data/guarded?q=good%20omens']);
    expect(await matcha('status')).not.toContain('/data');
    // One of several jobs at once, like any other command.
    const input = ['one', 'two'].map((q) => `run ${site.host} books words=${q}`).join('\n');
    expect((await run(['all'], { input })).out).toContain('=== 2 of 2 done');
    await rm(join(home, 'manifests', `${site.host}.ts`));
  });

  it('makes one command of what was just done, and tries it', async () => {
    const done = await matcha('open', `${site.host}/keeping/written?q=of`);
    const [tab = ''] = /^t\d+/m.exec(done) ?? [];
    const kept = await matcha('keep', tab, 'teas', 'words=of', '--about', 'words: like spring');
    expect(kept).toMatch(
      /^Kept\. From now on this is one command:\n {2}matcha run \S+ teas words=…\n/,
    );
    expect(kept).toContain('without the page');
    expect(kept).toContain('price: € 24.50');
    expect(kept).toContain('--- and 1 more like that ---');
    // It is there for whoever comes next, and works for other words.
    expect(await matcha('docs')).toContain('words: like spring');
    const spring = await matcha('run', site.host, 'teas', 'words=spring');
    expect(spring).toContain('Gyokuro of spring');
    expect(spring).not.toContain('Sencha');
    const again = await run(['keep', tab, 'teas', 'words=of']);
    expect(again.err).toContain('has a shortcut called teas already');
    const nothing = await run(['keep', tab, 'other', 'words=coffee']);
    expect(nothing).toMatchObject({ code: 1, out: '' });
    expect(nothing.err).toContain('Nothing that this tab asked or sent has "coffee" in it.');
    expect(nothing.err).toContain(`Next: matcha network ${tab}`);
    await matcha('close', tab);
  });

  it('does the same for a table in one command, and opens only a few pages', async () => {
    const input = 'tea\ngyokuro\nsencha\nhojicha\nkukicha\n';
    const place = `${site.origin}/keeping/task/{tea}`;
    const seenSince = async (press: string) => {
      const before = site.seen.length;
      const done = await run(['do', place, press, 'see:Saved', '--each', '-'], { input });
      expect(done).toMatchObject({ code: 0, err: '' });
      const seen = site.seen.slice(before);
      const of = (what: string) =>
        seen.filter((one) => one.startsWith(what)).map((one) => one.split('/').at(-1));
      return { ...done, pages: of('GET /keeping/task/'), of };
    };
    const quick = await seenSince('Hide');
    expect(quick.out).toContain('Done: all 4.');
    expect(quick.out).toContain('It did rows 1-2 on the page, and the others');
    expect(quick.out).toMatch(/^kukicha,.*true$/m);
    expect([...new Set(quick.pages)]).toEqual(['gyokuro', 'sencha']);
    expect(quick.of('PATCH').toSorted()).toEqual(['gyokuro', 'hojicha', 'kukicha', 'sencha']);
    // This one sends all of a tea, so each has to send its own.
    const all = await seenSince('Put away');
    expect(all.out).toContain('It did each row on a page, because it also sends what was there');
    expect(new Set(all.pages).size).toBe(4);
    expect(all.of('POST')).toHaveLength(4);
  });

  it('sends a form with a key in it for a whole table, and opens only a few pages', async () => {
    const { teas } = site.book;
    const input =
      'name,note\nMatcha,"Sift, then whisk"\nOolong,Half way\nRooibos,No tea\nChai,With milk\n';
    const fill = ['Name={name}', 'Kind=Green', 'Note={note}', 'Save', 'see:{name}'];
    const made = await run(['do', `${site.origin}/forms/teas/new`, ...fill, '--each', '-'], {
      input,
    });
    expect(made).toMatchObject({ code: 0, err: '' });
    expect(made.out).toContain('Done: all 4.');
    expect(made.out).toContain('It did rows 1-2 on the page, and the others');
    expect(made.out).toMatch(/^Chai,With milk,\/forms\/teas\/\d+$/m);
    const last = [...teas.values()].slice(-4);
    expect(last.map(({ name, kind }) => [name, kind])).toEqual(
      ['Matcha', 'Oolong', 'Rooibos', 'Chai'].map((name) => [name, '3']),
    );
    expect(last[0]).toEqual({ name: 'Matcha', kind: '3', note: 'Sift, then whisk', isSold: false });
  });

  it('leaves all else in a form as each page has it, and never what a step has set', async () => {
    const { teas } = site.book;
    const before = new Map(teas);
    // One that is black already comes first. Someone picks that there too, so it is no less sure.
    const input = 'id\n12\n13\n14\n15\n16\n';
    const words = ['do', `${site.origin}/forms/teas/{id}/edit`, 'Kind=Black', 'Save', 'see:Saved'];
    const done = await run([...words, '--each', '-'], { input });
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain('Done: all 5.');
    expect(done.out).toMatch(/It did rows 1,\d on the page, and the others/);
    for (const id of ['12', '13', '14', '15', '16']) {
      expect(teas.get(id)).toEqual({ ...before.get(id), kind: '5' });
    }
    expect(site.book.refused).toBe(0);
  });

  it('puts one more in a list only where that list is the same, and turns things off', async () => {
    const { teas } = site.book;
    const has = [['Milk'], ['Milk'], ['Milk', 'Sugar'], [], ['Honey', 'Milk']];
    has.forEach((goesWith, at) => {
      teas.set(`9${at}`, {
        name: `Tea ${at}`,
        kind: '5',
        note: '',
        isSold: at % 2 === 0,
        goesWith,
      });
    });
    const input = 'id\n90\n91\n92\n93\n94\n';
    const steps = ['Honey=on', 'Sold out=off', 'Save', 'see:Saved'];
    const words = ['do', `${site.origin}/forms/teas/{id}/edit`, ...steps, '--each', '-'];
    const done = await run(words, { input });
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain('Done: all 5.');
    has.forEach((before, at) => {
      const { goesWith, isSold } = teas.get(`9${at}`) ?? {};
      expect(new Set(goesWith)).toEqual(new Set([...before, 'Honey']));
      expect(isSold).toBe(false);
    });
  });

  it('makes many new ones from a page that picks a color for each', async () => {
    const input = 'title\nRed tea\nOld tea\nFine tea\nLate tea\nNew tea\n';
    const words = ['do', `${site.origin}/forms/labels/new`, 'Title={title}', 'Make it'];
    const { labels } = site.book;
    const done = await run([...words, 'see:It is made', '--new', '--each', '-'], { input });
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain('Done: all 5.');
    expect(done.out).toContain('The page makes up another color each time.');
    expect(labels.map(({ title }) => title).toSorted()).toEqual([
      'Fine tea',
      'Late tea',
      'New tea',
      'Old tea',
      'Red tea',
    ]);
    expect(new Set(labels.map(({ color }) => color)).size).toBe(2);
    expect(site.seen.filter((one) => one === 'GET /forms/labels/new')).toHaveLength(2);
  });

  it('looks up what something belongs to, when its data has only a number for that', async () => {
    const input = 'id\n101\n102\n103\n250\n';
    const wants = ['--want', 'label=Cups', '--want', 'shelf=Middle'];
    const before = site.seen.length;
    const done = await run(['do', `${site.origin}/keeping/crate/{id}`, ...wants, '--each', '-'], {
      input,
    });
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain(
      'id,label,shelf\n101,Cups,Middle\n102,From the Cellar,Top\n103,Pots,Cellar\n250,Lids,Cellar',
    );
    expect(done.out).toContain('asked the site for the others in the same way, without a page');
    const seen = site.seen.slice(before);
    const pages = seen.filter((one) => one.startsWith('GET /keeping/crate/'));
    expect([...new Set(pages)]).toEqual(['GET /keeping/crate/101', 'GET /keeping/crate/250']);
  });

  it('asks which one it is, when the first page has the same in two places', async () => {
    const box = `${site.origin}/keeping/box/`;
    const words = ['do', `${box}{id}`, '--want', 'shelf=Middle', '--each', '-'];
    const first = await run(words, { input: 'id\n1\n4\n2\n3\n5\n' });
    expect(first.code).toBe(1);
    const said = first.out + first.err;
    expect(said).toContain('Not sure about shelf. It could be "');
    expect(said).toContain('and say which one it is, with "learn".');
    expect(said).toContain('1,Middle\n4,Middle');
    expect(said).not.toMatch(/^[235],/m);
    const [tab = ''] = /^t\d+/.exec(await matcha('open', `${box}2`)) ?? [];
    await matcha('learn', tab, 'shelf=Cellar');
    const again = await run(words, { input: 'id\n1\n4\n2\n3\n5\n' });
    expect(again).toMatchObject({ code: 0, err: '' });
    expect(again.out).toContain('id,shelf\n1,Middle\n4,Middle\n2,Cellar\n3,Top\n5,Cellar');
  });

  it('reads what is in the fields of a form, and which one is picked in a list', async () => {
    const input = 'id\n11\n13\n15\n16\n';
    const wants = ['--want', 'name=Gyokuro', '--want', 'kind=Green'];
    const edit = `${site.origin}/forms/teas/{id}/edit`;
    const { teas } = site.book;
    teas.set('11', { name: 'Gyokuro', kind: '3', note: 'Gyokuro is shaded', isSold: false });
    teas.set('13', { name: 'Ceylon', kind: '5', note: '', isSold: false });
    teas.set('15', { name: 'Silver needle', kind: '8', note: 'Gyokuro', isSold: true });
    // Nobody has picked a kind for this one, so the list shows only a line.
    teas.set('16', { name: 'Keemun', kind: '', note: '', isSold: false });
    const done = await run(['do', edit, ...wants, '--each', '-'], { input });
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain(
      'id,name,kind\n11,Gyokuro,Green\n13,Ceylon,Black\n15,Silver needle,White',
    );
    expect(done.out).toMatch(/^16,Keemun,$/m);
    expect(done.out).toContain('asked the site for the others in the same way, without a page');
  });

  it('reads the same for a table in one command, also from two pages of each', async () => {
    const input = 'tea\nhojicha\ngyokuro\nsencha\n';
    const place = `${site.origin}/keeping/jar/{tea}`;
    const wants = ['--want', 'stock=Full', '--want', 'open=1,204', '--want', 'closed=0'];
    const words = ['do', place, 'go:/keeping/shelf/{tea}', ...wants, '--each', '-'];
    const to = join(home, 'teas.csv');
    const done = await run([...words, '--to', to], { input });
    expect(done).toMatchObject({ code: 0, err: '' });
    expect(done.out).toContain('Done: all 3.');
    expect(await readFile(to, 'utf8')).toBe(
      'tea,stock,open,closed\nhojicha,Full,"1,204",0\ngyokuro,Almost gone,4,2\nsencha,Almost gone,3,1\n',
    );
    const alone = await run(['do', place, 'see:Tea', '--to', to]);
    expect(alone.err).toContain('--to is for a table');
  });

  it('finds out what a page has sent, and sends that without the page', async () => {
    const opened = await matcha('open', `${site.origin}/sending/notes`);
    const [tab = ''] = /^t\d+/.exec(opened) ?? [];
    await matcha('do', tab, 'Note=Buy tea', 'Add', 'see:Said 201');
    const where = await matcha('network', tab, '--find', 'buy tea');
    expect(where).toContain('Sent text: Buy tea');
    expect(where).toContain('Came back: note.id, note.text, key');
    const [, step = ''] = /As a step: (send\(.*\))$/m.exec(where) ?? [];
    await matcha('close', tab);
    const code = (steps: string) => `import { cookie, number, send, site } from 'matcha';
      export default site('${site.host}', { shortcuts: { ${steps} } });`;
    const input = code(`
      add: [${step.replace('Buy tea', '{text}').replace(/read: {[^}]*}/, "read: { id: 'note.id' }")}],
      lose: [send('POST /sending/lost'), send('POST /sending/ok')],
      refuse: [send('POST /sending/no')],
    `);
    expect(await run(['manifest', 'set', '-'], { input })).toMatchObject({ code: 0, err: '' });
    const before = site.seen.length;
    const said = `Did: send:POST ${site.origin}/sending/add (201).`;
    expect(await matcha('do', site.host, step)).toContain(said);
    expect(site.seen.splice(before)).toEqual(['POST /sending/add']);
    expect(await matcha('run', site.host, 'add', 'text=Say "hi", {text}')).toContain(said);
    expect(site.seen.slice(before)).toEqual(['POST /sending/add']);

    const lost = await run(['run', site.host, 'lose']);
    expect(lost).toMatchObject({ code: 1, err: '' });
    expect(lost.out).toBe(
      `? ${site.host} did not answer. It may have worked. Look before you send it again.\nNot done: "send:POST ${site.origin}/sending/ok"`,
    );
    expect(site.seen).not.toContain('POST /sending/ok');
    const refused = await run(['run', site.host, 'refuse']);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('says that it did not work: {"ok":false,"why":"Not today"');
    await rm(join(home, 'manifests', `${site.host}.ts`));
  });

  it('runs an automation: it looks, decides, and works on a page', async () => {
    const { teas } = site.book;
    for (const id of ['70', '71', '72']) {
      teas.set(id, { name: `Tea ${id}`, kind: '3', note: '', isSold: id === '71' });
    }
    const file = join(home, 'notes.ts');
    await writeFile(
      file,
      `import { automation, on } from 'matcha';

type Tea = { name: string; price: number };
export default automation(['${site.host}'], async ({ note, ids = '70,71,72' }) => {
  const found: Tea[] = await on('${site.host}').get('/keeping/api/teas?n=20&q=', {
    name: 'teas[].name', price: 'teas[].price',
  });
  console.log('There are', found.length);
  const page = on('${site.host}');
  const done = [];
  for (const id of ids.split(',')) {
    await page.go(\`/forms/teas/\${id}/edit\`);
    if ((await page.look('Sold out')).includes('Sold out": on')) continue;
    await page.fill('Note', note);
    await page.fill('Sold out', true);
    await page.click('Save');
    await page.see('Saved');
    done.push({ id, left: found.length - 1 });
  }
  return done;
});
`,
    );
    const first = await run(['run', file, 'note=No more', 'ids=70,72']);
    expect(first).toMatchObject({ code: 0, err: '' });
    expect(first.out).toMatch(/^> There are \d+$/m);
    expect(first.out).toMatch(/^1\. id: 70\n {3}left: \d+\n2\. id: 72/m);
    expect(first.out).toContain(`Did: ${site.host} get, ${site.host} go ×2`);
    expect(teas.get('70')).toMatchObject({ note: 'No more', isSold: true });
    expect(teas.get('71')).toMatchObject({ note: '' });
    expect(teas.get('72')).toMatchObject({ note: 'No more', isSold: true });

    const to = join(home, 'notes.csv');
    const input = 'ids,note\n70,One\n71,Two\n99,Three\n72,Four\n';
    const all = await run(['run', file, '--each', '-', '--to', to], { input });
    expect(all.code).toBe(1);
    expect(all.out).toContain('Done: 3 of 4.');
    expect(all.out).toMatch(/\? row 3 \(ids=99 note=Three\): notes\.ts, line 1\d: /);
    expect(['70', '71', '72'].map((id) => teas.get(id)?.note)).toEqual(['One', 'Two', 'Four']);
    expect(await matcha('status')).not.toContain('/forms/teas/');
  });

  it('runs a program that is typed right behind the command', async () => {
    const { teas, notes } = site.book;
    const program = `
      const shop = on('${site.host}');
      const made = await shop.send('/forms/teas/new', { Name: 'Hojicha', Kind: 'Green' });
      const said = await shop.send('/forms/notes', { Note: 'Now at ' + made.page });
      return { made: made.page, said: said.page };`;
    const done = await run(['run'], { input: program });
    expect(done).toMatchObject({ code: 0, err: '' });
    const [, id = ''] = /made: \/forms\/teas\/(\d+)/.exec(done.out) ?? [];
    expect(teas.get(id)).toMatchObject({ name: 'Hojicha', kind: '3' });
    expect(notes.at(-1)).toBe(`Now at /forms/teas/${id}`);
    expect(done.out).toContain('said: /forms/notes');
    expect(done.out).toContain(`Did: ${site.host} send ×2.`);

    // A slip at the end is heard before the first line has done something.
    const before = notes.length;
    const slip = `await on('${site.host}').send('/forms/notes', { Note: 'Once' });\nlog('done');`;
    const wrong = await run(['run'], { input: slip });
    expect(wrong.code).toBe(1);
    expect(wrong.out).toContain('? automation.ts, line 2: There is no "log" here');
    expect(notes).toHaveLength(before);
  });

  it('keeps an automation in its room, and shows the page where it got stuck', async () => {
    const before = site.seen.length;
    const code = (body: string, sites = `['${site.host}']`) =>
      `import { automation, on } from 'matcha';\nexport default automation(${sites}, async () => {\n${body}\n});`;
    const tell = (body: string, sites?: string) => run(['run', '-'], { input: code(body, sites) });
    // It knows where the site is, and still can't get there by itself.
    const out = await tell(
      `return await fetch('${site.origin}/out').then(() => 'OPEN', (e) => 'shut');`,
    );
    expect(out).toMatchObject({ code: 0, out: expect.stringContaining('result: shut') });
    const other = await tell(`await on('${site.host}').go('/out');`, `['example.com']`);
    expect(other.code).toBe(1);
    expect(other.out).toContain(
      `? automation.ts, line 3: This automation is for example.com, and not for ${site.host.split(':')[0]}`,
    );
    expect(site.seen.slice(before)).toEqual([]);

    const stuck = await tell(`
      const page = on('${site.host}');
      await page.go('/forms/teas/70/edit');
      await page.click('Save for ever');`);
    expect(stuck.code).toBe(1);
    expect(stuck.out).toMatch(/\? automation\.ts, line 6: .*"Save for ever"/);
    const [, tab = ''] = /^(t\d+) /m.exec(stuck.out) ?? [];
    expect(stuck.out).toContain('textbox "Note"');
    await matcha('close', tab);
    const circle = `import { automation } from 'matcha';\nexport default automation(['a.com'], async () => 1);\nconst a: = 1;`;
    expect((await run(['run', '-'], { input: circle })).err).toContain(
      'no TypeScript that can run',
    );
    expect((await run(['run', join(home, 'none.ts')])).err).toContain('Could not read');
  });

  it('shows the person what is theirs', async () => {
    const page = await visit(await matcha('ask', 'show', 'Your login', '--name', 'site'));
    await expect.poll(() => page.getByLabel('User name', { exact: true }).inputValue()).toBe('sam');
    expect(await page.getByLabel('Password', { exact: true }).inputValue()).toBe(password);
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByText('Thanks. The agent can carry on.').waitFor();
    await page.close();
  });

  it('gives the person a vault to fill and to look into', async () => {
    const page = await visit(await matcha('vault'));
    const now = page.locator('main:visible');
    const list = page.locator('#list');
    await list.getByText(`sam  ·  ${site.host}`).waitFor();
    await now.getByRole('button', { name: 'Add' }).click();
    await now.getByLabel('Name', { exact: true }).fill('My Bank');
    await now.getByLabel('Website').fill(site.host);
    await now.getByLabel('User name or email').fill('jo');
    await now.getByLabel('Password', { exact: true }).fill(bankPassword);
    await now.getByLabel(/^Only me/).check();
    expect(await now.getByText('Where may they use it?').isVisible()).toBe(false);
    await now.getByRole('button', { name: 'Save' }).click();

    await now.getByLabel('Search').fill('bank');
    await expect.poll(() => list.getByRole('button').allInnerTexts()).toHaveLength(1);
    await list.getByRole('button', { name: 'my-bank' }).click();
    expect(await now.getByLabel('Password', { exact: true }).inputValue()).toBe(bankPassword);
    await now.getByLabel('Password', { exact: true }).fill(password);
    await now.getByLabel('New tags').fill('Client A, shop');
    await now.getByRole('button', { name: 'Save' }).click();
    await list.getByText('#client-a  #shop').waitFor();
    await list.getByRole('button', { name: 'my-bank' }).click();
    await now.getByText('What it was before').click();
    expect(await now.getByLabel(/^Until/).inputValue()).toBe(bankPassword);
    await now.getByRole('button', { name: 'Back' }).click();

    await now.getByRole('button', { name: 'Import' }).click();
    const csv = `name,url,username,password\nMail,https://mail.test/in,jo,${bankPassword}\nWifi,,,x\n`;
    const file = { name: 'passwords.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) };
    await now.getByLabel('The file').setInputFiles(file);
    await now.getByRole('button', { name: 'Import' }).click();
    await now.getByRole('heading', { name: 'Imported 1 login' }).waitFor();
    await now.getByText(/^Wifi: Its password is shorter/).waitFor();
    await now.getByRole('button', { name: 'Done' }).click();
    await now.getByLabel('Search').fill('');
    await expect.poll(() => list.getByRole('button').allInnerTexts()).toHaveLength(4);

    await now.getByRole('button', { name: 'Export' }).click();
    await now.getByLabel('Your password again').fill('not that one');
    await now.getByRole('button', { name: 'Save the file' }).click();
    await now.getByText('That is not the password.').waitFor();
    await now.getByLabel('Your password again').fill(theirs);
    const saving = page.waitForEvent('download');
    await now.getByRole('button', { name: 'Save the file' }).click();
    const saved = await saving;
    expect(saved.suggestedFilename()).toBe('matcha-logins.csv');
    const rows = await readFile(await saved.path(), 'utf8');
    expect(rows).toMatch(/^Title,URL,Username,Password,Notes,OTPAuth,Tags,Type\r\n/);
    expect(rows).toContain(`mail,https://mail.test/,jo,${bankPassword},,,,login`);
    await now.getByRole('heading', { name: 'Exported 4 logins' }).waitFor();
    await now.getByRole('button', { name: 'Done' }).click();

    // One project, with what the agent put in it.
    expect(await matcha('secret', 'tag', 'shop', 'site')).toMatch(/^site .*tags: shop$/);
    await page.reload();
    const tags = now.getByRole('group', { name: 'Tags' }).getByRole('button');
    await expect.poll(() => tags.allInnerTexts()).toEqual(['All', 'client-a', 'shop', 'No tag']);
    await tags.getByText('No tag').click();
    await expect.poll(() => list.getByRole('button').allInnerTexts()).toHaveLength(2);
    await tags.getByText('client-a').click();
    await expect.poll(() => list.getByRole('button').allInnerTexts()).toHaveLength(1);
    await now.getByRole('button', { name: 'Export' }).click();
    await now.getByText('1 login: my-bank').waitFor();
    await now.getByLabel('client-a').uncheck();
    await now.getByText('Pick one or more.').waitFor();
    await now.getByLabel('shop').check();
    await now.getByText('2 logins: my-bank, site').waitFor();
    await now.getByLabel('Your password again').fill(theirs);
    const project = page.waitForEvent('download');
    await now.getByRole('button', { name: 'Save the file' }).click();
    expect((await project).suggestedFilename()).toBe('matcha-shop.csv');
    const some = await readFile(await (await project).path(), 'utf8');
    expect(some.split('\r\n')).toHaveLength(4);
    expect(some).toMatch(/^my-bank,.*,shop$/m);
    expect(some).not.toContain('client-a');
    await now.getByRole('heading', { name: 'Exported 2 logins' }).waitFor();
    await now.getByRole('button', { name: 'Done' }).click();

    // The agent hears that there is more, and not what.
    const heardOf = await matcha('secrets');
    expect(heardOf).toContain('the person also has only-me secrets');
    expect(heardOf).not.toMatch(/my-bank|\bmail\b/);
    expect(await matcha('log')).not.toMatch(/my-bank|\bmail\b/);
    await page.close();
  });

  it('waits for the person before it uses what is only for them', async () => {
    const at = ['--env', 'bank'];
    expect(await matcha('env', 'new', 'bank', '--only-me')).toContain('Made bank');
    const locked = {
      code: 1,
      err: 'bank is only-me, and its person has to unlock it first.\nNext: matcha ask unlock "<what you need it for>" --env bank',
    };
    expect(await run(['open', `${site.origin}/login`, ...at])).toMatchObject(locked);
    const asked = await matcha('ask', 'unlock', 'Read your last bill', ...at);
    const page = await visit(asked);
    const now = page.locator('main:visible');
    await now.getByRole('heading', { name: 'Read your last bill' }).waitFor();
    await now.getByLabel(/^my-bank/).check();
    await now.getByRole('button', { name: 'Unlock' }).click();
    await now.getByText('Unlocked. The agent can carry on.').waitFor();
    expect(await matcha('answer', askOf(asked))).toBe('Unlocked.\nNext: matcha secrets --env bank');

    const known = await matcha('secrets', ...at);
    expect(known).toContain(`my-bank  login with password  for ${site.host}  user name: jo`);
    expect(known).not.toContain('mail');
    expect(known).toContain('Need another one? matcha ask unlock');
    const form = await matcha('open', `${site.origin}/login`, ...at);
    expect(form).toContain('! You have a login for this page: matcha sign-in my-bank t1');
    expect(await matcha('sign-in', 'my-bank', 't1', ...at)).toContain('Signed in with user name');
    const shown = await matcha('open', `${site.origin}/show?q=${bankPassword}`, ...at);
    expect(shown).toMatch(/\[secret: (my-bank|mail)[^\]]*\]/);
    expect((await run(['sign-in', 'my-bank'])).err).toContain('matcha env new');

    await page.goto(new URL('/vault', page.url()).href);
    await now.getByText('An agent may use some of your only-me secrets right now.').waitFor();
    await now.getByRole('button', { name: 'Lock' }).click();
    await now.getByLabel('Your password', { exact: true }).waitFor();
    expect(await run(['look', 't1', ...at])).toMatchObject(locked);
    expect(await matcha('status')).toContain('bank (only me): resting');

    // Someone who forgot their password gets back in with the paper.
    await now.getByRole('button', { name: 'I forgot it' }).click();
    await now.getByLabel('Recovery code').fill(recovery.toLowerCase().replaceAll('-', ' '));
    await now.getByLabel('New password').fill(theirs);
    await now.getByRole('button', { name: 'Use it' }).click();
    await page.locator('#list').getByText('my-bank').waitFor();
    await page.close();
    await matcha('env', 'delete', 'bank');
  });

  it('learns a page, and then reads and changes others like it in one command', async () => {
    const page = (id: number) => `${site.host}/tickets/${id}`;
    const strange = await run([page(1), 'title', 'state']);
    expect(strange).toMatchObject({ code: 1, err: '' });
    expect(strange.out).toContain('? Matcha does not know state on this page yet.');
    const [, one = ''] = /Next: matcha learn (t\d+) title="<what it says>"/.exec(strange.out) ?? [];
    expect(strange.out).toContain('Door squeaks');
    expect(await matcha('learn', one, 'title=Door squeaks', 'state=Open')).toMatch(/One page can/);
    const [two = ''] = (await matcha('open', page(2))).split(' ');
    const learned = await matcha('learn', two, 'title=Lamp is broken', 'state=open');
    expect(learned).toContain(`Learned title, from 2 pages. Now it can be read on every`);

    expect(await matcha(page(3), 'title', 'state')).toBe(
      `title: No hot water\nstate: Open\nhttp://${page(3)}`,
    );
    const button = refOf(await matcha('look', two, '--actions'), 'Close ticket');
    const clicked = await matcha('click', two, button);
    expect(clicked).toContain(`Next time, in one command: matcha ${page(2)} state="Closed"`);

    const change = [page(3), 'state=closed'];
    expect(await matcha(...change)).toContain(
      'Closed  (was Open. Did: click button "Close ticket")',
    );
    expect(site.desk.tickets.get('3')?.state).toBe('Closed');
    expect(await matcha(...change)).toContain('(already so, nothing was done)');
    expect(await run([page(4), 'state=Sold'])).toMatchObject({
      code: 1,
      out: expect.stringContaining('Do it once in this tab'),
    });
    expect(await matcha('map', site.host)).toContain('  state  change it: state=Closed');
  });

  it('runs a program that uses a key from the person, and never has it', async () => {
    const paid: unknown[] = [];
    const shop = createServer(
      { SNICallback: (_, done) => done(null, shops.for('localhost')) },
      ({ headers }, response) => {
        paid.push(headers.authorization);
        response.end(`Paid with ${headers.authorization}`);
      },
    ).listen(0, '127.0.0.1');
    await once(shop, 'listening');
    const address = `localhost:${(shop.address() as AddressInfo).port}`;

    const asked = await matcha(
      ...['ask', 'secret', 'Your shop key', '--name', 'shop', '--site', address, '--as', 'key'],
    );
    const page = await visit(asked);
    await page.getByLabel('Key', { exact: true }).fill(shopKey);
    // An agent can do more with a key than with a login, so that is what it says.
    await page.getByText('It can also put it in a file').waitFor();
    expect(await page.getByLabel('User name or email').isVisible()).toBe(false);
    await page.getByRole('button', { name: 'Save' }).click();
    expect(await matcha('answer', askOf(asked))).toContain(`shop  key  for ${address}`);
    await page.close();

    const program = `
      const headers = { authorization: 'Bearer ' + process.env.SHOP_KEY };
      const answer = await fetch('https://${address}/pay', { headers });
      console.log(process.argv.slice(1).join(), await answer.text());
      console.error(process.env.HTTPS_PROXY);
      process.exitCode = 7;`;
    // Programs reach this machine directly. For this test, they may not.
    const start = ['sh', '-c', 'NO_PROXY= no_proxy= exec "$0" "$@"', process.execPath];
    const args = ['--input-type=module', '-e', program, '--', '--json', 'may'];
    const env = { SHOP_KEY: '[secret: shop]' };
    const done = await run(['exec', '--why', 'Paying', ...start, ...args], { env });
    expect(done).toMatchObject({ code: 7, out: '--json,may Paid with Bearer [secret: shop]' });
    // Its pass is of no use to whoever finds it later.
    const { password: pass } = new URL(done.err);
    expect(pass).not.toBe('');
    expect(await connects(pass)).toBe(407);
    expect(paid).toEqual([`Bearer ${shopKey}`]);
    expect(await matcha('log')).toContain(`agent: program used shop on ${address}`);
    expect(await run(['exec', 'no-such-program'])).toMatchObject({ code: 2 });
    shop.close().closeAllConnections();
  });

  it('puts a key in a .env file, where a program without Matcha finds it', async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'matcha-work-')));
    const file = join(work, '.env');
    await writeFile(file, '# My shop\nPORT=3000\nAPI_KEY=[secret: api]\n');
    const said = await matcha('secret', 'write', file, 'API_KEY=api', 'SHOP_KEY=shop');
    expect(said).toMatch(
      /^Wrote API_KEY and SHOP_KEY to .*\.env\.\nThe real keys are in there now/,
    );
    expect(await readFile(file, 'utf8')).toBe(
      `# My shop\nPORT=3000\nAPI_KEY=${newKey}\nSHOP_KEY=${shopKey}\n`,
    );
    const program = 'console.log(process.env.API_KEY.length, process.env.SHOP_KEY.length)';
    const command = process.execPath;
    const done = await run([`--env-file=${file}`, '-e', program], { command });
    expect(done.out).toBe(`${newKey.length} ${shopKey.length}`);
    // None of the ways around the file tells what is in it.
    await matcha('secret', 'write', file, 'API_KEY=api', '--json');
    const all = await run(['all'], { input: `secret write ${file} API_KEY=api --json` });
    expect(all.out).toContain('1 of 1 done');
    const log = await matcha('log');
    expect(log).toContain(`secret write API_KEY=api SHOP_KEY=shop in ${file}`);
    // Nor does a page get it.
    const [tab = ''] = (await matcha('open', `${site.origin}/files/give`)).split(' ');
    const given = await run(['upload', tab, 'Resume', file]);
    expect(given).toMatchObject({ code: 1, err: expect.stringContaining('has a secret in it') });
    await matcha('close', tab);

    const login = await run(['secret', 'write', file, 'PASSWORD=site']);
    expect(login).toMatchObject({ code: 1, err: expect.stringContaining('site is a login') });
    // Whoever has a key of their own uses secrets, and does not get them.
    const { url } = await here();
    const made = await run(['key', 'new', 'writer']);
    const env = { MATCHA_URL: url, MATCHA_KEY: made.out };
    const other = await run(['secret', 'write', file, 'API_KEY=api'], { env });
    expect(other).toMatchObject({ code: 1, err: expect.stringContaining('never have them') });
    await matcha('key', 'remove', 'writer');
    await rm(work, { recursive: true });
  });

  it('does a whole form in one command, and stops where it does not work', async () => {
    const shop = `${site.origin}/slow-shop`;
    const steps = ['Your name=Ada', 'Gift=on', 'Size=Large', 'Save', 'see:Saved'];
    const done = await matcha('do', shop, ...steps);
    expect(done).toContain('Did: Your name, Gift, Size, Save, see:Saved.');
    expect(done).toMatch(/textbox "Your name".*: Ada/);
    expect(done).toMatch(/checkbox "Gift".*\[checked\]/);
    const tab = /^(t\d+) {2}Slow shop/m.exec(done)?.[1] ?? '';

    const stuck = await run(['do', tab, 'Mugs', 'Buy', 'Save', '--seconds', '1']);
    expect(stuck).toMatchObject({ code: 1, err: '' });
    expect(stuck.out).toContain('Did: Mugs.\n? Nothing to press here is called "Buy".');
    expect(stuck.out).toContain('Not done: Buy Save');
    expect(stuck.out).toContain('Mug 12');
    expect(await matcha('log')).toContain(`do ${tab} Mugs`);
    // A name also works where a ref does.
    expect(await matcha('click', tab, 'Save')).toMatch(/^(?:Nothing|No text) changed on the page/m);
    await matcha('close', tab);
  });

  it('puts right what a page changes in a form, and only then presses', async () => {
    const steps = ['Country=USA', 'State=Texas', 'Town=Waco', 'Gift=on', 'Send', 'see:Sent'];
    // Before the state is picked, right after it, and when all is filled in.
    for (const how of ['ms=0', 'ms=40', 'ms=90', 'ms=160', 'ms=250', 'ask&ms=60', 'ask&ms=700']) {
      const done = await matcha('do', `${site.origin}/address?${how}`, ...steps);
      expect(done, how).toContain('Sent 1, USA, Texas, Waco, true');
      await matcha('close', /^(t\d+) {2}/m.exec(done)?.[1] ?? '');
    }
    // The end of the command is no reason to leave it half done.
    const open = await matcha('do', `${site.origin}/address?ask&ms=700`, ...steps.slice(0, 3));
    expect(open).toMatch(/"State".*: Texas.*"Town".*: Waco/s);
    await matcha('close', /^(t\d+) {2}/m.exec(open)?.[1] ?? '');
  });

  it('fills in a form that the page draws anew after each choice', async () => {
    const steps = ['Kind=Company', 'News=on', 'Name=Ada', 'Send', 'see:Sent'];
    for (const ms of [0, 15, 60, 120, 300]) {
      const done = await matcha('do', `${site.origin}/redraw?ms=${ms}`, ...steps);
      expect(done, `${ms}`).toContain('Sent 1, Company, true, Ada');
      await matcha('close', /^(t\d+) {2}/m.exec(done)?.[1] ?? '');
    }
  });

  it('presses the new button when the page draws it anew right then, and only once', async () => {
    const done = await matcha('do', `${site.origin}/long-list`, 'Buy', 'see:Bought');
    expect(done).toContain('Bought 1');
    await matcha('close', /^(t\d+) {2}/m.exec(done)?.[1] ?? '');
  });

  it('does not press when the page does not keep what was picked', async () => {
    const steps = ['Country=USA', 'State=Texas', 'Gift=on', 'Send', 'see:Sent'];
    const { out, code } = await run(['do', `${site.origin}/address?never`, ...steps]);
    expect(code).toBe(1);
    expect(out).toContain('"State" does not stay as filled in. The page changes that back.');
    expect(out).toContain('Not done: Send see:Sent');
    expect(out).not.toContain('Sent 1');
    await matcha('close', /^(t\d+) {2}/m.exec(out)?.[1] ?? '');
  });

  it('makes several choices on a page that loads again for each one', async () => {
    for (const ms of [0, 30, 80, 200]) {
      const page = `${site.origin}/shelf?ms=${ms}`;
      const steps = ['Sort by=Price', 'In stock=on', 'Show', 'see:Shown by'];
      const done = await matcha('do', page, ...steps);
      expect(done, `${ms}`).toContain('Shown by Price, true');
      await matcha('close', /^(t\d+) {2}/m.exec(done)?.[1] ?? '');
    }
  });

  it('waits for a word as long as it can still come, and no longer', async () => {
    const order = `${site.origin}/order-late`;
    const { out, code } = await run(['do', order, 'see:Total', 'Order']);
    expect(code).toBe(1);
    expect(out).toContain('"Total" did not show up, and nothing moves on this page any more.');
    const tab = /^(t\d+) {2}/m.exec(out)?.[1] ?? '';
    // Something was done now. What comes of that can take longer than a page takes to be quiet.
    expect(await matcha('do', tab, 'Order', 'see:Order placed')).toContain('Order placed');
    // Who says how long gets that long.
    const longer = await run(['do', order, 'see:Total', '--seconds', '2']);
    expect(longer.out).toContain('"Total" did not show up.');
    // This page gets its news by itself.
    const build = await matcha('do', `${site.origin}/build?ms=2500`, 'see:Passed');
    expect(build).toContain('Passed');
    for (const one of [out, longer.out, build]) {
      await matcha('close', /^(t\d+) {2}/m.exec(one)?.[1] ?? '');
    }
  });

  it('does several jobs at once, in one command', async () => {
    const input = `matcha do ${site.origin}/slow-shop "Your name=Ada" Save see:Saved
do ${site.origin}/slow-shop "Your name=Bob" Save see:Saved   # another tab
open ${site.origin}/list --find Swap
click t99 "${'a very long name '.repeat(8)}"`;
    const { out, err, code } = await run(['all'], { input });
    expect({ err, code }).toEqual({ err: '', code: 0 });
    const answers = out.split(/\n\n(?==== )/);
    expect(answers).toHaveLength(5);
    expect(answers[0]).toMatch(/Did: Your name, Save, see:Saved.*: Ada/s);
    expect(answers[1]).toMatch(/Did: Your name, Save, see:Saved.*: Bob/s);
    expect(answers[2]).toContain('button "Swap"');
    expect(answers[3]).toContain('There is no tab t99.');
    expect(answers[4]).toMatch(/^=== 1 of 4 not done, or not completely:\n4\. click t99 .{60,}…$/);
    for (const [, tab = ''] of out.matchAll(/^(t\d+) {2}/gm)) await matcha('close', tab);
    expect(await run(['all', 'open a.test'])).toMatchObject({ code: 2 });
  });

  it('reads the same things on many pages, and leaves no tabs', async () => {
    const before = await matcha('status');
    const { out, err, code } = await run([`${site.origin}/tickets/{2,3}`, 'reported by', 'price']);
    expect({ err, code }).toEqual({ err: '', code: 1 });
    expect(out).toMatch(/tickets\/2 .*Bo Chen.*tickets\/3 .*Cy Diaz/s);
    expect(out.match(/\? The page does not say "price"/g)).toHaveLength(2);
    expect(out).toContain('teach it on one of these pages');
    expect(await matcha('status')).toBe(before);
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
    const child = spawn('sh', ['-c', `"${main}" docs | head -1`], {
      env: { ...process.env, MATCHA_HOME: home },
    });
    let err = '';
    child.stderr.on('data', (chunk) => (err += chunk));
    await new Promise((done) => child.on('close', done));
    expect(err).toBe('');
  });

  /** An agent that takes tools. It says what it typed there, and gets what it sees. */
  const plugged = async (transport: unknown) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport as Parameters<typeof client.connect>[0]);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual(['matcha']);
    const say = async (commands: string, input?: string) => {
      const { content, isError } = await client.callTool({
        name: 'matcha',
        arguments: { commands, ...(input && { input }) },
      });
      const [first, ...parts] = content as { type: string; text: string }[];
      heard += JSON.stringify([first, ...parts.filter(({ type }) => type !== 'image')]);
      return { isError, text: first?.text ?? '', parts };
    };
    return { say, close: () => client.close() };
  };
  const PICTURE = { type: 'image', mimeType: 'image/png' };

  it('works for an agent on another machine that has MCP and no command line', async () => {
    const { url, key } = await here();
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', url), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    });
    const { say, close } = await plugged(transport);
    const two = await say('look t5\nscreenshot t5');
    expect(two.text).toMatch(/^=== look t5\nt5 {2}Your account/);
    expect(two.parts).toMatchObject([PICTURE]);
    expect(await say('look t99')).toMatchObject({
      ...{ isError: true, text: 'There is no tab t99.\nNext: matcha status' },
    });
    const report = await say(`download ${site.origin}/files/report.csv`);
    expect(report.text).toMatch(/^report\.csv {2}\(23 bytes\)/);
    expect(report.parts).toMatchObject([{ type: 'resource', resource: { text: REPORT } }]);
    // This is the key of the command line, which may write keys in files. Here they would be told.
    const cv = join(home, 'cv.txt');
    await writeFile(cv, 'I am Ada');
    const refused = [
      ...['secret write .env API_KEY=api', `upload t5 Resume ${cv}`, `do t5 file:Resume=${cv}`],
      ...[`screenshot t5 --to ${home}/`, 'secret write .env API_KEY=api --json'],
    ];
    for (const line of refused) {
      const { isError, text } = await say(line);
      expect({ isError, text }, line).toEqual({
        ...{ isError: true, text: expect.stringContaining('is on another machine') },
      });
    }
    for (const line of ['exec -- env', 'stop', 'serve']) {
      expect((await say(line)).text).toContain('only works in a terminal');
    }
    await close();
  });

  it('plugs into a program on this machine, that starts it', async () => {
    const work = await realpath(await mkdtemp(join(tmpdir(), 'matcha-plugged-')));
    await writeFile(join(work, 'cv.txt'), 'I am Ada');
    const env = {
      ...(process.env as Record<string, string>),
      ...{ MATCHA_HOME: home, MATCHA_ALLOW_PRIVATE_NETWORK: '1', MATCHA_NO_UPDATE_CHECK: '1' },
      CLAUDE_PROJECT_DIR: work,
    };
    const { say, close } = await plugged(
      new StdioClientTransport({ command: main, args: ['mcp'], env }),
    );
    const form = await say(`open ${site.origin}/files/give`);
    const tab = form.text.slice(0, form.text.indexOf(' '));
    const all = await say(`matcha all <<'END'
matcha do ${tab} file:Photos=cv.txt
screenshot ${tab}
END`);
    expect(all.text).toMatch(/=== 2 of 2 done$/);
    expect(all.text).toContain('Did: Photos.');
    expect(all.parts).toMatchObject([PICTURE]);
    expect((await say(`upload ${tab} Resume ${home}/here.json`)).text).toContain(`not in ${work}`);
    // The file is there, and the start of what is in it is in the answer.
    const report = await say(`download ${site.origin}/files/report.csv --to papers/`);
    expect(report.text).toContain(`Saved ${join(work, 'papers/report.csv')}`);
    expect(report.parts).toMatchObject([{ resource: { text: REPORT } }]);
    expect(await readFile(join(work, 'papers/report.csv'), 'utf8')).toBe(REPORT);
    const code = (await say(`open ${site.origin}/code`)).text.split(' ')[0];
    const note = await say(`type ${code} Note -`, 'A long\ntext "with quotes"');
    expect(note.text).toMatch(/Note.*: A long ⏎ text "with quotes"/);
    expect((await say('look t1 | head -3')).text).toContain('There is no shell here');
    await close();
    // The browser goes on for others.
    expect(await matcha('status')).toContain(tab);
    await rm(work, { recursive: true });
  });

  it('gives files to a page, and saves the ones from there', async () => {
    const work = await mkdtemp(join(tmpdir(), 'matcha-work-'));
    const [cv, mine] = [join(work, 'cv.txt'), join(work, 'mine')];
    await writeFile(cv, 'I am Ada');
    const form = await matcha('open', `${site.origin}/files/give`);
    const tab = form.slice(0, form.indexOf(' '));
    expect(form).toContain('button "Resume" [takes a file]');
    expect(await matcha('upload', tab, 'Resume', cv)).toContain('+ listitem: cv.txt says I am Ada');
    expect(await run(['upload', tab, 'Resume', join(home, 'here.json')])).toMatchObject({
      code: 1,
      err: expect.stringContaining('belongs to Matcha'),
    });

    const report = await matcha('download', `${site.origin}/files/report.csv`, '--to', mine);
    expect(report).toContain(`Saved ${mine}  (23 bytes)`);
    expect(await readFile(mine, 'utf8')).toBe(REPORT);
    await matcha('download', `${site.origin}/files/report.csv`, '--to', `${work}/`);
    const second = await matcha('download', `${site.origin}/files/report.csv`, '--to', `${work}/`);
    expect(second).toContain(`report-2.csv  (23 bytes. report.csv was there already)`);
    const { out } = await run(['all'], {
      input: `do ${tab} "file:Photos=${cv}"\nscreenshot ${tab} --to "${work}/"\nlook ${tab}`,
    });
    expect(out).toContain('Did: Photos.');
    expect(out).toContain(`Saved ${join(work, tab)}.png`);
    expect((await readFile(join(work, `${tab}.png`))).subarray(1, 4).toString()).toBe('PNG');
    // Nobody can get around what they may not read by asking the Matcha that is running.
    const { url, key } = await here();
    const typed = await fetch(new URL('/typed', url), {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify({ words: ['upload', tab, 'Resume', cv] }),
    });
    expect(await typed.json()).toEqual({});
    await rm(work, { recursive: true });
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
    expect(await send(`${link}/see`)).toBe(423);
    // Files are big, and only someone with a key may send those.
    const big = JSON.stringify({
      tab: 't99',
      ref: 'e1',
      files: [{ name: 'a', data: 'a'.repeat(4e6) }],
    });
    expect(await send('/v1/upload', { authorization }, big)).toBe(404);
    expect(await send(`${link}/password`, { origin: url }, big)).toBe(400);
    expect(await send('/vault/items')).toBe(423);
    expect(await send('/vault/items', { origin: 'https://evil.test' })).toBe(403);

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

    // Taking a key back also stops the programs that were started with it.
    const authorizedBy = `Bearer ${(await run(['key', 'new', 'worker'])).out}`;
    const started = await fetch(new URL('/v1/exec', url), {
      ...{ method: 'POST', headers: { authorization: authorizedBy }, body: '{"program":"node"}' },
    });
    const { pass } = (await started.json()) as { pass: string };
    expect(await connects(pass)).toBe(200);
    await matcha('key', 'remove', 'worker');
    expect(await connects(pass)).toBe(403);
  });

  it('says so when a second one is started in the same place', async () => {
    expect(await run(['serve', '--port', '0'])).toMatchObject({
      code: 1,
      err: 'Matcha is already running here.',
    });
  });

  it('never told the agent the password, and never wrote it down', async () => {
    expect(heard).not.toContain(password);
    expect(heard).not.toContain(newKey);
    expect(heard).not.toContain(shopKey);
    expect(heard).not.toContain(bankPassword);
    for (const file of ['log.jsonl', 'matcha.log', 'vault.db']) {
      const text = await readFile(join(home, file), 'latin1');
      for (const secret of [password, bankPassword, theirs, recovery]) {
        expect(text, file).not.toContain(secret);
      }
    }
  });
});
