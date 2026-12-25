import type { Look, Runner, RunnerHost, Secret } from '@matcha/core';
import { parseSheet } from '@matcha/shortcuts';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { newKey, startTestSite, type TestSite } from './site.ts';

/**
 * Every RunnerHost must pass these. The host has to allow private network addresses,
 * because the test site runs on this machine.
 */
export function runnerContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  // Side by side, because each test has a browser of its own.
  describe.concurrent(`${name} keeps the runner promises`, () => {
    let site: TestSite;
    let other: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, other] = await Promise.all([startTestSite(), startTestSite()]);
      host = await makeHost();
    });
    afterAll(async () => {
      await Promise.all([site?.close(), other?.close()]);
    });

    const password = 'correct horse';
    const it = test
      .extend('vault', (): Secret[] => [
        { name: 'site-login', kind: 'login', sites: [site.host], username: 'sam', value: password },
      ])
      .extend('start', ({ vault }, { onCleanup }) => {
        const started: Runner[] = [];
        onCleanup(async () => {
          await Promise.all(started.map((runner) => runner.stop()));
        });
        return async (id = `env-${++count}`) => {
          const runner = await host.start({
            environment: { tenant: 'local', id, settings: {} },
            secrets: async () => vault,
            keep: async (secret) => void vault.push(secret),
          });
          started.push(runner);
          return runner;
        };
      })
      .extend('runner', ({ start }) => start());

    /** Opens a page and looks at it. `ref` finds something to use by its name. */
    const visit = async (runner: Runner, url: string) => {
      return usable(await runner.open(url));
    };
    const see = async (runner: Runner, tab: string) => usable(await runner.look(tab));
    const usable = ({ lines, ...rest }: Look) => {
      const ref = (label: string) => {
        const line = lines.find(
          (text) => /^\s*(textbox|button|combobox) /.test(text) && text.includes(`"${label}"`),
        );
        const found = /\[((?:f\d+)?e\d+)\]/.exec(line ?? '')?.[1];
        if (!found) throw new Error(`No ref for ${label} in:\n${lines.join('\n')}`);
        return found;
      };
      return { ...rest, page: lines.join('\n'), ref };
    };
    const click = (ref: string) => ({ do: 'click', ref }) as const;
    const signIn = async (runner: Runner) => {
      const { tab, ref } = await visit(runner, `${site.origin}/login`);
      await runner.fill(tab, ref('Password'), 'site-login');
      await runner.act(tab, click(ref('Sign in')));
      return tab;
    };

    describe('using pages', () => {
      it('says what changed after an action, without another look', async ({ runner }) => {
        const { tab, page, ref } = await visit(runner, `${site.origin}/list`);
        expect(page).toContain('Bread');
        expect(await runner.act(tab, click(ref('Swap')))).toMatchObject({
          what: 'button "Swap"',
          added: [expect.stringContaining('Eggs')],
          gone: [expect.stringContaining('Bread')],
        });
        const chosen = await runner.act(tab, { do: 'choose', ref: ref('Size'), option: 'Large' });
        expect(chosen.added.join()).toContain('Size Large');
        const same = await runner.act(tab, { do: 'press', key: 'Escape' });
        expect(same).toMatchObject({ added: [], gone: [] });
        expect(same).not.toHaveProperty('lines');
      });

      it('shows the new page when an action leads to one, and old refs stop working', async ({
        runner,
      }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/login`);
        const { lines } = await runner.act(tab, click(ref('Sign in')));
        expect(lines?.join()).toContain('textbox "Password"');
        for (const old of [ref('Password'), ref('Sign in')]) {
          await expect(runner.act(tab, click(old))).rejects.toMatchObject({ code: 'REF_STALE' });
        }
      });

      it('explains why something could not be used', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/list`);
        const wrong = { do: 'choose', ref: ref('Size'), option: 'Huge' } as const;
        await expect(runner.act(tab, wrong)).rejects.toThrow(/not in the list/);
        await expect(runner.act(tab, click(ref('Switched off')))).rejects.toThrow(/switched off/);
        await expect(runner.act(tab, click('e999'))).rejects.toMatchObject({ code: 'REF_STALE' });
        await expect(runner.act('t99', click('e1'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('waits for text that shows up later', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/later`);
        expect(await runner.wait(tab, 'ready NOW', 5000)).toMatchObject({ found: true });
        expect(await runner.wait(tab, 'never', 100)).toMatchObject({ found: false });
      });

      it('goes back, and says what the site answered', async ({ runner }) => {
        const { tab, status, notices } = await runner.open(site.origin);
        expect({ status, notices }).toEqual({ status: 200, notices: [] });
        const away = await runner.go(tab, '/account');
        expect(away.title).toBe('Sign in');
        expect(away.notices.join()).toContain(`You asked for ${site.origin}/account`);
        await runner.go(tab, site.origin);
        await runner.go(tab, `${site.origin}/list`);
        const { title, lines } = await runner.back(tab);
        expect([title, lines.join()]).toEqual(['Home', expect.stringContaining('Find Jane')]);
        await runner.close(tab);
        expect(await runner.tabs()).toEqual([]);
      });

      it('tells the agent about pop-up questions', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/ask`);
        const { notices } = await runner.act(tab, click(ref('Delete')));
        expect(notices.join()).toContain('Delete it all?');
        expect((await runner.look(tab)).notices).toEqual([]);
      });

      it('shows the data a page asked for', async ({ runner }) => {
        const { tab, lines } = await runner.open(`${site.origin}/app?q=jan`);
        // It loads its data late, and is still shown in full.
        expect(lines.join()).toContain('Janet Roe');
        const made = (await runner.requests(tab)).find(({ url }) => url.includes('/api/people'));
        expect(made).toMatchObject({ method: 'GET', type: 'fetch', status: 200 });
        const body = await runner.body(tab, made?.request ?? '');
        expect(body).toContain('Janet Roe');
        expect(body).toContain('"access_token":"[hidden: 12 letters]"');
        await runner.go(tab, site.origin);
        await expect(runner.body(tab, made?.request ?? '')).rejects.toMatchObject({
          code: 'NOT_FOUND',
          next: `go ${tab} ${site.origin}/app?q=jan`,
        });
      });

      it('shows the HTML of one thing, for writing a sheet', async ({ runner }) => {
        const { tab, lines } = await runner.open(`${site.origin}/search?q=jane`);
        const ref = /link "Jane Doe" \[(\w+)\]/.exec(lines.join('\n'))?.[1] ?? '';
        const { inside, html } = await runner.html(tab, ref);
        expect(inside).toEqual(['html', 'body', 'div.hit']);
        expect(html).toBe('<a href="/p/Jane Doe">Jane Doe</a>');
      });

      it('will not open files or browser pages', async ({ runner }) => {
        for (const url of ['file:///etc/passwd', 'chrome://version', 'javascript:alert(1)']) {
          await expect(runner.open(url)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
        }
      });

      it('is still signed in after a restart, with the same tab names', async ({ start }) => {
        const first = await start('returning');
        await first.close((await first.open(site.origin)).tab);
        const tab = await signIn(first);
        await first.stop();

        const second = await start('returning');
        expect(await second.tabs()).toMatchObject([
          { tab, url: `${site.origin}/account`, title: 'Your account' },
        ]);
        expect((await second.open(site.origin)).tab).not.toBe(tab);
      });
    });

    describe('keeping secrets', () => {
      it('hides them in the page, title, address and errors', async ({ runner }) => {
        const { tab, url, title } = await runner.open(`${site.origin}/show?q=${password}`);
        const seen = JSON.stringify([url, title, await runner.look(tab), await runner.tabs()]);
        expect(seen).toContain('[secret: site-login]');
        expect(seen).not.toMatch(/correct.{0,3}horse/);
        expect(seen).not.toContain(btoa(password));
        const failure = await runner.act(tab, click(password)).then(() => 'no error', String);
        expect(failure).not.toBe('no error');
        expect(failure).not.toContain(password);
      });

      it('does not help anyone guess one', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/show?q=${password}`);
        for (const guess of ['correct', password]) {
          expect(await runner.wait(tab, guess, 0)).toMatchObject({ found: false });
        }
      });

      it('shows that a field is filled, but not with what', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/login`);
        const { added } = await runner.fill(tab, ref('Password'), 'site-login');
        expect(added.join()).toContain('[secret: site-login]');
        const filled = await see(runner, tab);
        expect(filled.page).toContain('[secret: site-login]');
        expect(filled.page).not.toContain(password);
        expect(filled.hidden).toEqual(['site-login']);
      });

      it('signs in with one command, user name and all', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/login`);
        const more = { user: ref('Username'), enter: true };
        const done = await runner.fill(tab, ref('Password'), 'site-login', more);
        expect(done).toMatchObject({ title: 'Your account' });
        expect(done.lines?.join()).toContain('Welcome back');
      });

      it('keeps a typed password hidden after the page reveals it', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/reveal`);
        const text = 'hunter2222';
        const typed = await runner.act(tab, {
          do: 'type',
          ref: ref('Password'),
          text,
          enter: false,
        });
        const revealed = await runner.act(tab, click(ref('Show password')));
        const { page, hidden } = await see(runner, tab);
        expect(JSON.stringify([typed, revealed, page])).not.toContain(text);
        expect(hidden).toEqual(['typed password']);
      });

      it('saves a new key from a page without ever showing it', async ({ runner, vault }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/new-key`);
        const made = await runner.act(tab, click(ref('Make a key')), { private: true });
        const before = await see(runner, tab);
        const as = { name: 'new-key', kind: 'api_key' } as const;
        expect(await runner.save(tab, before.ref('Key'), as)).toEqual({
          ...as,
          sites: [site.host],
          letters: newKey.length,
        });
        const after = await see(runner, tab);
        expect(JSON.stringify([made, before, after])).not.toContain(newKey);
        expect(after.page).toContain('[secret: new-key]');
        expect(vault.at(-1)).toMatchObject({ name: 'new-key', value: newKey });
      });

      it('fills a login only into a password field', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/login`);
        await expect(runner.fill(tab, ref('Username'), 'site-login')).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
        });
      });

      it('refuses to fill one on another site, or in a frame on or from another site', async ({
        runner,
      }) => {
        for (const url of [
          `${other.origin}/login`,
          `${other.origin}/frame?src=${site.origin}/login`,
          `${site.origin}/frame?src=${other.origin}/login`,
        ]) {
          const { tab, ref } = await visit(runner, url);
          await expect(runner.fill(tab, ref('Password'), 'site-login'), url).rejects.toMatchObject({
            code: 'NOT_ALLOWED',
          });
        }
      });
    });

    describe('for a person', () => {
      it('gives a picture, and passes on clicks and typing', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/login`);
        const { data, width, height } = await runner.picture(tab);
        expect(Buffer.from(data, 'base64').subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
        expect(width).toBeGreaterThan(height);
        // Focuses the first field, the way a click by a person would.
        await runner.act(tab, click(ref('Username')));
        await runner.hand(tab, { do: 'text', text: 'sam' });
        await runner.hand(tab, { do: 'key', key: 'Tab' });
        await runner.hand(tab, { do: 'text', text: password });
        const { page, ...rest } = await see(runner, tab);
        expect(page).toContain('sam');
        expect(JSON.stringify([page, rest])).not.toContain(password);
        await runner.hand(tab, { do: 'key', key: 'Enter' });
        expect(await runner.wait(tab, 'Welcome back', 5000)).toMatchObject({ found: true });
      });
    });

    it('waits for a page that is still building itself', async ({ runner }) => {
      const { lines } = await runner.open(`${site.origin}/heavy`);
      expect(lines.join()).toContain('Part 1');
    });

    it('says so when a page never finishes', async ({ runner }) => {
      const { tab, notices } = await runner.open(`${site.origin}/endless`);
      expect(notices).toEqual([expect.stringMatching(/still loading/)]);
      expect((await runner.look(tab)).notices).toEqual([]);
    });

    describe('shortcuts', () => {
      const sheet = (ways: object[]) =>
        parseSheet(
          JSON.stringify({
            version: 1,
            site: site.host,
            signed_out: { url_includes: '/login' },
            shortcuts: {
              find: { about: 'Find', kind: 'read', inputs: { q: { about: 'Name' } }, ways },
            },
          }),
        );
      const html = { from: 'html', rows: '.hit', empty: '.none', fields: { name: 'a' } };
      const json = { from: 'json', rows: 'results', fields: { name: 'name' } };
      const rowsOf = (...names: string[]) => ({
        ok: true,
        rows: names.map((name) => ({ name })),
        more: false,
        notices: [],
      });
      const jane = rowsOf('Jane Doe', 'Janet Roe');

      it('gives the same rows from data, a finished page, and a web app', async ({ runner }) => {
        const ways = sheet([
          { via: 'request', get: '/api/people?q={q}', read: json },
          { via: 'request', get: '/search?q={q}', read: html },
          { via: 'page', open: '/app?q={q}', read: html },
          { via: 'page', open: '/pick', steps: [{ click_text: '{q}' }], read: html },
        ]);
        for (const way of [0, 1, 2, 3]) {
          expect(await runner.tryWay(ways, 'find', way, { q: 'jan' }, 50)).toEqual(jane);
          expect(await runner.tryWay(ways, 'find', way, { q: 'zzz' }, 50)).toEqual(rowsOf());
        }
        expect(await runner.tabs()).toEqual([]);
      });

      it('reads on to the next pages, until there are enough rows', async ({ runner }) => {
        const read = { ...html, next: '[rel=next]@href' };
        const ways = sheet([
          { via: 'request', get: '/pages', read },
          { via: 'page', open: '/pages', read },
        ]);
        for (const way of [0, 1]) {
          expect(await runner.tryWay(ways, 'find', way, {}, 50)).toEqual(
            rowsOf('Jane Doe', 'Janet Roe', 'Sam Poe'),
          );
          expect(await runner.tryWay(ways, 'find', way, {}, 2)).toEqual({ ...jane, more: true });
        }
      });

      it('never reads the old rows while new ones are on their way', async ({ runner }) => {
        const steps = [{ click_text: '{q}' }];
        const ways = sheet([{ via: 'page', open: '/slow', steps, read: html }]);
        for (const q of ['Go there', 'Load it']) {
          expect(await runner.tryWay(ways, 'find', 0, { q }, 50), q).toEqual(rowsOf('Jane Doe'));
        }
      });

      it('says so when nothing on the page says what to click', async ({ runner }) => {
        const ways = sheet([
          { via: 'page', open: '/pick', steps: [{ click_text: '{q}' }], read: html },
        ]);
        expect(await runner.tryWay(ways, 'find', 0, { q: 'j.n' }, 50)).toEqual({
          ok: false,
          reason: 'not_found',
          problem: 'Nothing on the page says "j.n".',
        });
      });

      it('uses the real login, and says when there is none', async ({ runner }) => {
        const ways = sheet([{ via: 'request', get: '/api/private', read: json }]);
        expect(await runner.tryWay(ways, 'find', 0, {}, 50)).toMatchObject({
          reason: 'signed_out',
        });
        await signIn(runner);
        expect(await runner.tryWay(ways, 'find', 0, {}, 50)).toEqual(rowsOf('Only for you'));
      });

      it('gives nothing back when the site sends us somewhere else', async ({ runner }) => {
        const to = `/away?to=${other.origin}/search?q=jane`;
        const ways = sheet([
          { via: 'request', get: to, read: html },
          { via: 'page', open: to, read: html },
        ]);
        for (const way of [0, 1]) {
          expect(await runner.tryWay(ways, 'find', way, {}, 50)).toMatchObject({
            reason: 'broken',
          });
        }
      });

      it('hides secrets in results', async ({ runner }) => {
        const read = { from: 'html', rows: 'p', fields: { text: '.' } };
        const ways = sheet([{ via: 'request', get: '/show?q={q}', read }]);
        const result = JSON.stringify(await runner.tryWay(ways, 'find', 0, { q: password }, 50));
        expect(result).toContain('[secret: site-login]');
        expect(result).not.toContain(password);
        expect(result).not.toContain(btoa(password));
      });
    });

    it('can be stopped twice', async ({ runner }) => {
      await Promise.all([runner.stop(), runner.stop()]);
      await runner.gone;
    });
  });
}
