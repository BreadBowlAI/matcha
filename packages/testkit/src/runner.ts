import type { Runner, RunnerHost, Secret } from '@matcha/core';
import { parseSheet } from '@matcha/shortcuts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/**
 * Every RunnerHost must pass these. The host has to allow private network addresses,
 * because the test site runs on this machine.
 */
export function runnerContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe(`${name} keeps the runner promises`, () => {
    let site: TestSite;
    let other: TestSite;
    let host: RunnerHost;
    let running: Runner | undefined;
    let count = 0;

    beforeAll(async () => {
      [site, other] = await Promise.all([startTestSite(), startTestSite()]);
      host = await makeHost();
    });
    afterEach(async () => {
      await running?.close();
    });
    afterAll(async () => {
      await Promise.all([site?.close(), other?.close()]);
    });

    const password = 'correct horse';
    const secret = (): Secret => ({
      name: 'site-login',
      kind: 'login',
      sites: [site.host],
      value: password,
    });
    const start = async (id = `env-${++count}`, secrets: Secret[] = [secret()]) => {
      running = await host.start({
        environment: { tenant: 'local', id, settings: {} },
        secrets: async () => secrets,
      });
      return running;
    };
    const refOf = (page: string, label: string) => {
      const line = page
        .split('\n')
        .find((text) => /^\s*- (textbox|button) /.test(text) && text.includes(`"${label}"`));
      const ref = /\[ref=(\w+)\]/.exec(line ?? '')?.[1];
      if (!ref) throw new Error(`No ref for ${label} in:\n${page}`);
      return ref;
    };
    const signIn = async (runner: Runner) => {
      const { tab } = await runner.openTab(`${site.origin}/login`);
      const { page } = await runner.observe(tab);
      await runner.fill(tab, refOf(page, 'Password'), 'site-login');
      await runner.act(tab, { do: 'click', ref: refOf(page, 'Sign in') });
      return tab;
    };

    it('signs in with a secret it never shows, and is still signed in after a restart', async () => {
      const first = await start('returning');
      const { tab } = await first.openTab(`${site.origin}/login`);
      const { page } = await first.observe(tab);
      await first.fill(tab, refOf(page, 'Password'), 'site-login');
      const filled = await first.observe(tab);
      expect(filled.page).not.toContain(password);
      expect(filled.page).toContain('[secret: site-login]');
      expect(filled.hidden).toEqual(['site-login']);
      await first.act(tab, { do: 'click', ref: refOf(filled.page, 'Sign in') });
      expect((await first.observe(tab)).title).toBe('Your account');
      await first.close();

      const second = await start('returning');
      const [back] = await second.tabs();
      expect(back).toMatchObject({ url: `${site.origin}/account`, title: 'Your account' });
    });

    it('hides secrets in the page, title, address and errors', async () => {
      const runner = await start();
      const { tab, url, title } = await runner.openTab(`${site.origin}/show?q=${password}`);
      const seen = JSON.stringify([url, title, await runner.observe(tab), await runner.tabs()]);
      expect(seen).not.toMatch(/correct.{0,3}horse/);
      expect(seen).not.toContain(btoa(password));
      const failure = await runner
        .act(tab, { do: 'press', key: password })
        .then(() => 'no error', String);
      expect(failure).not.toBe('no error');
      expect(failure).not.toContain(password);
    });

    it('keeps a typed password hidden after the page reveals it', async () => {
      const runner = await start();
      const { tab } = await runner.openTab(`${site.origin}/reveal`);
      const { page } = await runner.observe(tab);
      await runner.act(tab, {
        do: 'type',
        ref: refOf(page, 'Password'),
        text: 'hunter2222',
        enter: false,
      });
      const typed = await runner.observe(tab);
      expect(typed.page).not.toContain('hunter2222');
      await runner.act(tab, { do: 'click', ref: refOf(typed.page, 'Show password') });
      const revealed = await runner.observe(tab);
      expect(revealed.page).not.toContain('hunter2222');
      expect(revealed.hidden).toEqual(['typed password']);
    });

    it('fills a login only into a password field', async () => {
      const runner = await start();
      const { tab } = await runner.openTab(`${site.origin}/login`);
      const { page } = await runner.observe(tab);
      await expect(runner.fill(tab, refOf(page, 'Username'), 'site-login')).rejects.toMatchObject({
        code: 'NOT_ALLOWED',
      });
    });

    it('refuses to fill a secret on another site', async () => {
      const runner = await start();
      const { tab } = await runner.openTab(`${other.origin}/login`);
      const { page } = await runner.observe(tab);
      await expect(runner.fill(tab, refOf(page, 'Password'), 'site-login')).rejects.toMatchObject({
        code: 'NOT_ALLOWED',
      });
    });

    it('refuses to fill when the right site is framed by another, or the other way round', async () => {
      const runner = await start();
      for (const [outer, inner] of [
        [other, site],
        [site, other],
      ] as const) {
        const { tab } = await runner.openTab(`${outer.origin}/frame?src=${inner.origin}/login`);
        const { page } = await runner.observe(tab);
        await expect(runner.fill(tab, refOf(page, 'Password'), 'site-login')).rejects.toMatchObject(
          { code: 'NOT_ALLOWED' },
        );
      }
    });

    it('says when a ref is out of date', async () => {
      const runner = await start();
      const { tab } = await runner.openTab(site.origin);
      const ref = refOf((await runner.observe(tab)).page, 'Do nothing');
      await runner.go(tab, `${site.origin}/login`);
      await expect(runner.act(tab, { do: 'click', ref })).rejects.toMatchObject({
        code: 'REF_STALE',
      });
    });

    it('tells the agent about pop-up questions', async () => {
      const runner = await start();
      const { tab } = await runner.openTab(`${site.origin}/ask`);
      const { page } = await runner.observe(tab);
      await runner.act(tab, { do: 'click', ref: refOf(page, 'Delete') });
      expect((await runner.observe(tab)).notices.join()).toContain('Delete it all?');
      expect((await runner.observe(tab)).notices).toEqual([]);
    });

    it('will not open files or browser pages', async () => {
      const runner = await start();
      for (const url of ['file:///etc/passwd', 'chrome://version', 'javascript:alert(1)']) {
        await expect(runner.openTab(url)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      }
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
      const html = {
        from: 'html',
        rows: '.hit',
        empty: '.none',
        fields: { name: 'a' },
      };
      const json = { from: 'json', rows: 'results', fields: { name: 'name' } };
      const jane = { ok: true, rows: [{ name: 'Jane Doe' }, { name: 'Janet Roe' }] };

      it('gives the same rows from data, a finished page, and a web app', async () => {
        const runner = await start();
        const ways = sheet([
          { via: 'request', get: '/api/people?q={q}', read: json },
          { via: 'request', get: '/search?q={q}', read: html },
          { via: 'page', open: '/app?q={q}', read: html },
        ]);
        for (const way of [0, 1, 2]) {
          expect(await runner.tryWay(ways, 'find', way, { q: 'jan' })).toEqual(jane);
          expect(await runner.tryWay(ways, 'find', way, { q: 'zzz' })).toEqual({
            ok: true,
            rows: [],
          });
        }
        expect(await runner.tabs()).toEqual([]);
      });

      it('uses the real login, and says when there is none', async () => {
        const runner = await start();
        const ways = sheet([{ via: 'request', get: '/api/private', read: json }]);
        expect(await runner.tryWay(ways, 'find', 0, {})).toMatchObject({ reason: 'signed_out' });
        await signIn(runner);
        expect(await runner.tryWay(ways, 'find', 0, {})).toEqual({
          ok: true,
          rows: [{ name: 'Only for you' }],
        });
      });

      it('gives nothing back when the site sends us somewhere else', async () => {
        const runner = await start();
        const to = `/away?to=${other.origin}/search?q=jane`;
        const ways = sheet([
          { via: 'request', get: to, read: html },
          { via: 'page', open: to, read: html },
        ]);
        for (const way of [0, 1]) {
          expect(await runner.tryWay(ways, 'find', way, {})).toMatchObject({ reason: 'broken' });
        }
      });

      it('hides secrets in results', async () => {
        const runner = await start();
        const read = { from: 'html', rows: 'p', fields: { text: '.' } };
        const ways = sheet([{ via: 'request', get: '/show?q={q}', read }]);
        const result = JSON.stringify(await runner.tryWay(ways, 'find', 0, { q: password }));
        expect(result).toContain('[secret: site-login]');
        expect(result).not.toContain(password);
        expect(result).not.toContain(btoa(password));
      });
    });

    it('can be closed twice', async () => {
      const runner = await start();
      await Promise.all([runner.close(), runner.close()]);
      await runner.gone;
    });
  });
}
