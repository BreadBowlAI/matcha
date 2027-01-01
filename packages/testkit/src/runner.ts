import {
  type Environment,
  type Look,
  type Runner,
  type RunnerHost,
  type Secret,
  toHideOf,
} from '@matcha/core';
import { type Action, MOST_BYTES } from '@matcha/protocol';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { newPair } from './file-pages.ts';
import {
  accountId,
  codeSeed,
  newKey,
  newKeys,
  orderId,
  startTestSite,
  type TestSite,
} from './site.ts';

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
    const environment = (id: string): Environment => ({ tenant: 'local', id, settings: {} });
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
            environment: environment(id),
            secrets: async () => vault.filter(({ name }) => !name.startsWith('other-')),
            toHide: async () => vault.flatMap(toHideOf),
            // Adds to what is there, like a real vault does.
            keep: async (secret) => {
              const old = vault.find(({ name }) => name === secret.name);
              if (old) Object.assign(old, secret);
              else vault.push(secret);
            },
            manifests: async () => [],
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
    /** To another page, in time, and all of it comes. */
    const goOn = async (runner: Runner, tab: string, started: number) => {
      const url = `${site.origin}/list`;
      const { notices, ...page } = await runner.go(tab, url);
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(page).toMatchObject({ url, title: 'List' });
      // A slow computer needs longer, and then this is the only thing to say about it.
      if (notices.length === 0) return;
      expect(notices).toEqual([expect.stringMatching(/^The page was still loading/)]);
      await vi.waitFor(async () => expect((await runner.look(tab)).notices).toEqual([]), 10_000);
    };
    const usable = ({ lines, ...rest }: Look) => {
      const ref = (label: string) => {
        const parts = lines.flatMap((line) => line.split(' | '));
        const part = parts.find((text) =>
          new RegExp(`(textbox|button|combobox) "[^"]*${label}`).test(text),
        );
        const found = /\[((?:f\d+)?e\d+)\]/.exec(part ?? '')?.[1];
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

      it('keeps the lines of code, and of what is in a field', async ({ runner }) => {
        const { page } = await visit(runner, `${site.origin}/code`);
        expect(page).toMatch(
          /^```\ndef f\(x\):\n {4}if x:\n {8}return 1\n```\nlink "return" \[e\d+\] -> \/f$/m,
        );
        expect(page).toMatch(/^textbox "Note" \[e\d+\]: one ⏎ {3}two$/m);
      });

      it('explains why something could not be used', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/list`);
        const wrong = { do: 'choose', ref: ref('Size'), option: 'Huge' } as const;
        await expect(runner.act(tab, wrong)).rejects.toThrow(
          '"Huge" is not in the list. It has: "Small", "Large (3 left)".',
        );
        await expect(runner.act(tab, click(ref('Switched off')))).rejects.toThrow(/switched off/);
        await expect(runner.act(tab, click('e999'))).rejects.toMatchObject({ code: 'REF_STALE' });
        await expect(runner.act('t99', click('e1'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('picks from lists that the site made itself, open or not', async ({ runner }) => {
        const { tab } = await visit(runner, `${site.origin}/lists`);
        const refOf = async (name: string) => {
          const found = await runner.find(tab, name, 'click', 0);
          const field = 'ref' in found ? found : await runner.find(tab, name, 'set', 0);
          return 'ref' in field ? field.ref : expect.fail(JSON.stringify(field));
        };
        const choose = async (name: string, option: string) =>
          runner.act(tab, { do: 'choose', ref: await refOf(name), option });

        // Not the link that is called the same.
        const { url, what, now, gone } = await choose('Category', 'travel');
        expect({ url, what }).toEqual({ url: `${site.origin}/lists`, what: 'combobox "Category"' });
        expect(now.join('\n')).toMatch(/Category is Travel[\s\S]*combobox "Category".*: Travel/);
        // That a list opened and closed on the way is not news.
        expect([...now, ...gone].join()).not.toContain('Meals');

        // It was open already, and pressing it closes it.
        await runner.act(tab, click(await refOf('Category')));
        expect((await choose('Category', 'Meals')).added.join()).toContain('Category is Meals');
        await expect(choose('Category', 'Food')).rejects.toThrow(
          '"Food" is not in the list. It has: "Travel", "Meals", "Not now".',
        );
        await expect(choose('Category', 'Not now')).rejects.toThrow("it can't be picked right now");
        // Left open, the list would lie over what comes next.
        expect((await see(runner, tab)).page).not.toContain('option "Meals"');

        // Made of nothing but boxes, and it stays open when you press it again.
        await expect(choose('Size', 'extra')).rejects.toThrow(
          '"extra" could be more than one option. It has: "Extra small", "Extra large".',
        );
        expect((await choose('Size', 'Large')).added.join()).toContain('Size is Large (3 left)');

        // One where you can pick more stays open, and many sites only save when it closes.
        expect((await choose('Labels', 'Idea')).added.join()).toContain('Saved Idea');
        expect((await choose('Labels', 'Bug')).added.join()).toContain('Saved Bug,Idea');
        expect((await see(runner, tab)).page).not.toContain('option "Bug"');

        // Always open, and two lists have the same choice.
        expect((await choose('Shape', 'None')).added.join()).toContain('Shape is None');
        expect((await choose('Colour', 'Red')).added.join()).toContain('Colours: Red');
        expect((await choose('Colour', 'Green')).added.join()).toContain('Colours: Red,Green');
        // Pressing it again would take it away.
        expect(await choose('Colour', 'Red')).toMatchObject({ added: [], gone: [] });

        // The same in a list of the browser itself.
        const press = async (name: string) => runner.act(tab, click(await refOf(name)));
        expect((await choose('Countries', 'Fiji')).added.join()).toContain('Countries: Fiji');
        expect((await choose('Countries', 'Norway')).added.join()).toContain(
          'Countries: Norway,Fiji',
        );
        expect((await press('Peru')).added.join()).toContain('Countries: Norway,Peru,Fiji');
        expect(await runner.find(tab, 'Norway', 'click', 0)).toMatchObject({ is: 'on' });
        expect((await press('Norway')).added.join()).toContain('Countries: Peru,Fiji');
        expect(await runner.find(tab, 'Norway', 'click', 0)).toMatchObject({ is: 'off' });

        // It shows what fits when you type. It could be another Oslo, also when it is the only one.
        await expect(choose('Town', 'Oslo')).rejects.toThrow('It has: "Oslo, Norway".');
        const town = await choose('Town', 'Oslo, Norway');
        expect(town.added.join()).toContain('Town is Oslo, Norway');
        await expect(choose('Language', 'Norsk')).rejects.toThrow('That is no list.');
      });

      it('says so when a box of the browser itself takes the clicks', async ({ start }) => {
        const runner = await start('blocked');
        const plain = await visit(runner, site.origin);
        const { notices } = await runner.act(plain.tab, click(plain.ref('Do nothing')));
        expect(notices).toEqual([]);

        const { tab, ref } = await visit(runner, `${site.origin}/share-screen`);
        await runner.act(tab, click(ref('Share')));
        const deaf = await runner.act(tab, click(ref('Say hi')));
        // A Mac opens no such box in a window that is away.
        if (deaf.added.length === 0) {
          const again = `go ${tab} ${site.origin}/share-screen --env blocked`;
          expect(deaf.notices).toEqual([expect.stringContaining(again)]);
        }
        const { page } = await usable(await runner.go(tab, `${site.origin}/share-screen`));
        const [hi = ''] = /button "Say hi" \[(\w+)\]/.exec(page)?.slice(1) ?? [];
        expect((await runner.act(tab, click(hi))).added.join()).toContain('Heard you');
      });

      it('says how a person can do a check for robots, in the same tab', async ({ start }) => {
        const runner = await start('checked');
        const { tab, notices } = await runner.open(`${site.origin}/data/robots`);
        const ask = `ask help "Show ${site.host} that you are a person" --tab ${tab} --env checked`;
        expect(notices).toEqual([expect.stringContaining(`This is a check for robots`)]);
        expect(notices[0]).toMatch(new RegExp(`matcha ${ask}$`));
      });

      it('says no to cookies when their box is in the way, and never yes', async ({ runner }) => {
        const go = async (query: string) => {
          const { tab, ref } = await visit(runner, `${site.origin}/covered?${query}`);
          return runner.act(tab, click(ref('Go on')));
        };
        const { added, notices } = await go('cookies&no');
        expect(added.join()).toContain('You went on');
        expect(notices).toEqual([expect.stringContaining('pressed "Reject all"')]);
        // Everything else is for the agent to decide about.
        for (const query of ['cookies', 'no']) {
          await expect(go(query)).rejects.toThrow(
            /covered by .* Press one of these first: "Accept all"/,
          );
        }
      });

      it('presses a card itself, and not the button in its middle', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/cards`);
        const pot = await runner.act(tab, click(ref('Tea pot')));
        expect(pot.added.join()).toContain('Tea pot.');
        const tin = await runner.act(tab, click(ref('Tea tin')));
        expect(tin.added.join()).toContain('Tea pot. Tea tin.');
        await expect(runner.act(tab, click(ref('Tea set')))).rejects.toThrow(
          /holds more than one: "Buy", "Throw away". Press the one you mean/,
        );
      });

      it.for(['native', 'inert', 'promised'])(
        'means what is in the open box, and not what is behind it (%s)',
        async (way, { runner }) => {
          const { tab } = await visit(runner, `${site.origin}/sure?way=${way}`);
          const find = (name: string) => runner.find(tab, name, 'click', 0);
          const refOf = async (name: string) => {
            const found = await find(name);
            return 'ref' in found ? found.ref : expect.fail(JSON.stringify(found));
          };
          expect(await find('Delete')).toMatchObject({ refs: { length: 2 } });
          const first = await refOf('Tea pot > Delete');
          await runner.act(tab, click(first));
          const from = Date.now();
          await expect(runner.act(tab, click(first))).rejects.toThrow(
            /covered by "Delete Tea pot\? Cancel Delete More". Press one of these first: "Cancel", "Delete"/,
          );
          expect(Date.now() - from).toBeLessThan(4_000);
          // It is what people have to look at first, wherever the page keeps it.
          expect((await runner.look(tab)).lines[0]).toMatch(/^dialog/);
          const { added } = await runner.act(tab, click(await refOf('Delete')));
          expect(added.join()).toContain('Delete Tea pot? Yes.');
          expect((await runner.look(tab)).lines[0]).not.toMatch(/^dialog/);
          // Closed again, so now it could be any of them.
          expect(await find('Delete')).toMatchObject({ refs: { length: 2 } });
          if (way !== 'promised') return;
          // What the box opens next to itself could be meant too.
          await runner.act(tab, click(await refOf('Tea pot > Delete')));
          await runner.act(tab, click(await refOf('More')));
          expect(await find('Delete')).toMatchObject({ refs: { length: 2 } });
        },
      );

      it('closes the calendar of the field before', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/calendar`);
        await runner.act(tab, { do: 'type', ref: ref('Day'), text: '5 May', enter: false });
        const { page } = await see(runner, tab);
        expect(page).toContain('button "Done"');
        const { added } = await runner.act(tab, click(ref('Go on')));
        expect(added.join()).toContain('You went on');
        expect((await see(runner, tab)).page).toContain('5 May');
      });

      it('goes on in the tab that a click opened', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/new-tab`);
        const next = await runner.act(tab, click(ref('Book')));
        expect(next).toMatchObject({ tab: 't2', title: 'Later' });
        expect(next.lines?.join()).toContain('# Later');
        expect(next.notices).toEqual([expect.stringContaining('It opened a new tab, t2')]);
        expect(await runner.tabs()).toHaveLength(2);
      });

      it('shows what a click only put in another order', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/sort`);
        const { now, notices } = await runner.act(tab, click(ref('Age')));
        expect(now.join('\n')).toMatch(/1 \| Cy\s+row.*2 \| Bob/);
        expect(notices).toEqual(['This column is sorted now: highest or Z first.']);
        const { page } = await see(runner, tab);
        expect(page).toMatch(/columns: button "Age".* \[descending\] \| Name/);
      });

      it.for(['/filter', '/filter?slow'])(
        'types so that a page that only hears keys hears it too: %s',
        async (path, { runner }) => {
          const { tab } = await runner.open(site.origin + path);
          const field = await runner.find(tab, 'Name', 'set', 0);
          if (!('ref' in field)) throw new Error('No box to filter by.');
          await runner.act(tab, { do: 'type', ref: field.ref, text: 'Bob', enter: false });
          const { page } = await see(runner, tab);
          expect(page).toContain('Bob');
          expect(page).not.toContain('Ada');
        },
      );

      it('does not wait for a page inside the page that never answers', async ({ runner }) => {
        const { tab, lines } = await runner.open(`${site.origin}/stuck-inside`);
        const ref = /button "Do nothing" \[(\w+)\]/.exec(lines.join('\n'))?.[1] ?? '';
        const started = Date.now();
        await runner.act(tab, click(ref));
        expect(Date.now() - started).toBeLessThan(6000);
      });

      it('sees what a button does that could not be used at first', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/not-yet`);
        const { added } = await runner.act(tab, click(ref('Send')));
        expect(added.join()).toContain('Thank you');
      });

      it('waits for text that shows up later', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/later`);
        expect(await runner.wait(tab, 'ready NOW', 5000)).toMatchObject({ found: true });
        expect(await runner.wait(tab, 'never', 100)).toMatchObject({ found: false });
      });

      it('finds things by name, also when they show up later', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/list`);
        const kind = async (name: string, use: 'click' | 'set') => {
          const target = await runner.find(tab, name, use, 0);
          return 'is' in target ? target.is : target;
        };
        expect(await kind('swap', 'click')).toBe('button');
        expect(await kind('Size', 'set')).toBe('list');
        // On a slow computer it can be still by now, and then that is said too.
        expect(await kind('Switched off', 'click')).toMatchObject({ off: true });
        expect(await kind('Swap', 'set')).toMatchObject({ close: [] });

        // On a slow machine it can be there before the first look, and that shows nothing.
        const slow = await vi.waitFor(async () => {
          const { tab } = await runner.open(`${site.origin}/later-button`);
          expect(await runner.find(tab, 'Go on', 'click', 0)).toEqual({ close: [] });
          return tab;
        }, 15_000);
        const found = await runner.find(slow, 'Go on', 'click', 5000);
        // What was found can be used right away, though nobody looked again.
        if (!('ref' in found)) throw new Error('It was not found.');
        expect(await runner.act(slow, click(found.ref))).toMatchObject({
          what: 'button "Go on"',
          added: [expect.stringContaining('Went on')],
        });
      });

      it('stops looking for a name when nothing happens on the page any more', async ({
        runner,
      }) => {
        const { tab } = await runner.open(`${site.origin}/list`);
        expect(await runner.find(tab, 'Swop', 'click', 60_000)).toMatchObject({ isStill: true });
      });

      it('looks at a page without a tab, and waits for late words', async ({ runner }) => {
        const { origin } = site;
        const { lines, title, status } = await runner.glance(`${origin}/later`, ['ready now']);
        expect({ title, status }).toEqual({ title: 'Later', status: 200 });
        expect(lines.join()).toContain('Ready now');
        const app = await runner.glance(`${origin}/app?q=jan`, ['janet']);
        expect(app.lines.join()).toContain('Janet Roe');
        expect(await runner.glance(`${origin}/list`, ['no such word'])).toMatchObject({
          title: 'List',
        });
        await expect(runner.glance('file:///etc/passwd', ['root'])).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
        });
        expect(await runner.tabs()).toEqual([]);
      });

      it('knows what is on, what is off, and what opens a list', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/slow-shop`);
        const gift = await runner.find(tab, 'Gift', 'set', 5000);
        expect(gift).toMatchObject({ is: 'off' });
        await runner.act(tab, click('ref' in gift ? gift.ref : ''));
        expect(await runner.find(tab, 'Gift', 'set', 0)).toMatchObject({ is: 'on' });
        expect(await runner.find(tab, 'Your name', 'set', 0)).toMatchObject({ is: 'field' });
        expect(await runner.find(tab, 'Size', 'click', 0)).toMatchObject({ is: 'menu' });
      });

      it('waits for what an action asked the site for', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/slow-shop`);
        const press = async (name: string) => {
          const found = await runner.find(tab, name, 'click', 5000);
          return runner.act(tab, click('ref' in found ? found.ref : ''));
        };
        expect((await press('Save')).added.join()).toContain('Saved');
        // The old list goes away at once, and that is only half of it.
        const { added, gone } = await press('Mugs');
        expect(added.join()).toContain('Mug 12');
        expect(gone.join()).toContain('Tea 12');
      });

      it('shows a page as new when a site put it there without loading one', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/slow-shop`);
        const all = await runner.find(tab, 'Everything', 'click', 5000);
        const { lines, url, added } = await runner.act(tab, click('ref' in all ? all.ref : ''));
        expect(url).toBe(`${site.origin}/slow-shop/all`);
        expect(lines?.join()).toContain('a cup, number 12');
        expect(added).toEqual([]);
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

      it('loads a page again, but sends no form twice', async ({ runner }) => {
        const { tab } = await visit(runner, `${site.origin}/slow-shop`);
        const field = await runner.find(tab, 'Your name', 'set', 5000);
        const ref = 'ref' in field ? field.ref : '';
        await runner.act(tab, { do: 'type', ref, text: 'Ada', enter: false });
        expect((await see(runner, tab)).page).toContain('Ada');
        const again = await runner.go(tab);
        expect(again).toMatchObject({ tab, title: 'Slow shop', notices: [] });
        expect(again.lines.join()).not.toContain('Ada');

        // This one opens in a new tab, and it is asked for before that tab is there.
        const { tab: other, ref: refOf } = await visit(runner, `${site.origin}/files`);
        const shown = await runner.act(other, click(refOf('Print')));
        expect(shown).toMatchObject({ status: 200, url: `${site.origin}/files/print` });
        expect((await runner.requests(shown.tab))[0]).toMatchObject({ method: 'POST' });
        const refused = { code: 'NOT_SUPPORTED' };
        await expect(runner.go(shown.tab)).rejects.toMatchObject(refused);
        await expect(runner.download(shown.tab, { most: 1e6 })).rejects.toMatchObject(refused);
      });

      it('numbers tabs in the order that they were asked for', async ({ runner }) => {
        const paths = ['/list', '/', '/files', '/later', '/sort'];
        const all = await Promise.all(paths.map((path) => runner.open(site.origin + path)));
        expect(all.map(({ tab }) => tab)).toEqual(['t1', 't2', 't3', 't4', 't5']);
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
        const { body } = await runner.requestOf(tab, made?.request ?? '');
        expect(body).toContain('Janet Roe');
        expect(body).toContain('"access_token":"[hidden h1: 12 letters]"');
        await runner.go(tab, site.origin);
        await expect(runner.requestOf(tab, made?.request ?? '')).rejects.toMatchObject({
          code: 'NOT_FOUND',
          next: `go ${tab} ${site.origin}/app?q=jan`,
        });
      });

      it('shows what a site sent without saying what it is, when that is text', async ({
        runner,
      }) => {
        const { tab } = await runner.open(`${site.origin}/bare-app`);
        const all = await runner.requests(tab);
        const of = (end: string) => all.find(({ url }) => url.endsWith(end))?.request ?? '';
        expect((await runner.requestOf(tab, of('/bare'))).body).toBe('only words');
        await expect(runner.requestOf(tab, of('?picture'))).rejects.toThrow(
          'is not text, and the site',
        );
      });

      it('shows the HTML of one thing', async ({ runner }) => {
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
        expect((await second.look(tab)).lines.join()).toContain('Welcome back');
        expect((await second.open(site.origin)).tab).not.toBe(tab);
      });

      it('lets a page send what it was sending when its tab is closed', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/hasty`);
        await runner.act(tab, click(ref('Send')));
        await runner.close(tab);
        // Gone at once for everyone else.
        expect(await runner.tabs()).toEqual([]);
        await expect(runner.look(tab)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await vi.waitUntil(() => site.arrived.includes('/hasty/send'), { timeout: 5000 });
      });

      it('loads a tab from before a restart only when someone needs it', async ({ start }) => {
        const first = await start('asleep');
        // Others open the list too, at the same time.
        const { tab } = await first.open(`${site.origin}/list?asleep`);
        const other = (await first.open(`${site.origin}/later`)).tab;
        await first.stop();

        const visits = () => site.seen.filter((one) => one === 'GET /list?asleep').length;
        const before = visits();
        const second = await start('asleep');
        expect(await second.tabs()).toMatchObject([{ tab, title: 'List' }, { tab: other }]);
        expect(visits()).toBe(before);
        // Two at once are still one visit.
        const [one, two] = await Promise.all([second.look(tab), second.find(tab, 'x', 'click', 0)]);
        expect(one).toMatchObject({ tab, title: 'List' });
        expect('ref' in two).toBe(false);
        expect(visits()).toBe(before + 1);
        await second.close(other);
        await expect(second.look(other)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await second.stop();

        // Also one that nobody touched is still there after the next one.
        expect(await (await start('asleep')).tabs()).toMatchObject([{ tab, title: 'List' }]);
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

      it('hides them too where they may not be used', async ({ runner, vault }) => {
        const { origin, host: sites } = site;
        vault.push({ name: 'other-key', kind: 'api_key', sites: [sites], value: 'battery staple' });
        const { lines } = await runner.open(`${origin}/show?q=battery staple`);
        expect(lines.join()).toContain('[secret: other-key]');
        expect(lines.join()).not.toContain('battery staple');
        const header = ['X-Key: [secret: other-key]'];
        const asked = runner.request({ url: `${origin}/api/echo`, method: 'GET', headers: header });
        await expect(asked).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('hides a new token in addresses, links and titles', async ({ runner }) => {
        const start = `${site.origin}/tokens`;
        const opened = await runner.open(start);
        const names = ['title'];
        const read = await runner.read({ address: start, kinds: [], values: {}, names });
        const all = [opened, await runner.glance(start, ['Welcome']), read, await runner.tabs()];
        for (const seen of all) {
          expect(JSON.stringify(seen)).toContain('access_token=[hidden: 20 letters]');
          expect(JSON.stringify(seen)).not.toContain(newKey);
        }
        expect(opened.lines.join()).toContain('reset_token=[hidden: 20 letters]');
        expect(opened.lines.join()).toContain('/list?page=2');
      });

      it('does not help anyone guess one', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/show?q=${password}`);
        for (const guess of ['correct', password]) {
          expect(await runner.wait(tab, guess, 0)).toMatchObject({ found: false });
        }
        const { lines } = await runner.glance(`${site.origin}/show?q=${password}`, [password]);
        expect(lines.join()).toContain('[secret: site-login]');
        expect(lines.join()).not.toContain(password);
        // A right guess gets the same answer as a wrong one.
        const buttons = (await runner.open(`${site.origin}/button?q=${password}`)).tab;
        // Only how long the page stood still can be different.
        const ask = async (name: string) => ({
          ...(await runner.find(buttons, name, 'click', 0)),
          isStill: true,
        });
        expect(await ask(password)).toEqual(await ask('wrong donkey'));
        expect(await ask(`${password} > Go`)).toEqual(await ask('wrong donkey > Go'));
        expect(await ask('Go')).toHaveProperty('ref');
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

      it('fills user name and password at once, and presses Enter', async ({ runner }) => {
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
        const made = await runner.act(tab, click(ref('Make a key')));
        const before = await see(runner, tab);
        const as = { name: 'new-key', as: 'key' } as const;
        expect(await runner.save(tab, before.ref('Key'), as)).toEqual({
          name: 'new-key',
          kind: 'api_key',
          sites: [site.host],
          has: ['key'],
          letters: newKey.length,
        });
        const after = await see(runner, tab);
        expect(JSON.stringify([made, before, after])).not.toContain(newKey);
        expect(after.page).toContain('[secret: new-key]');
        expect(vault.at(-1)).toMatchObject({ name: 'new-key', value: newKey });
      });

      it.for(['/reveal', '/reveal?swap', '/reveal?frame'])(
        'lets nobody take a password apart, or save it as a key: %s',
        async (path, { runner, vault }) => {
          const value = 'maple-tr33house';
          vault.push({ name: 'shop', kind: 'login', sites: [site.host], value });
          const { tab, ref } = await visit(runner, site.origin + path);
          await runner.fill(tab, ref('Password'), 'shop');
          const field = async () => (await see(runner, tab)).ref('Password');
          const press = (key: string) => runner.act(tab, { do: 'press', key });
          const isWhole = async () => {
            for (const key of ['Home', 'ArrowRight', 'End']) await press(key);
            for (const key of ['Backspace', 'Delete', 'Space', 'z']) {
              await expect(press(key), key).rejects.toMatchObject({
                code: 'NOT_ALLOWED',
                message: expect.stringContaining('The field has [secret: shop] in it'),
              });
            }
            expect((await see(runner, tab)).page).toMatch(/"Password".*: \[secret: shop\]$/m);
            const saved = runner.save(tab, await field(), { name: 'way-out', as: 'key' });
            await expect(saved).rejects.toThrow('a field to type a password in');
          };
          await isWhole();
          // It is an ordinary field now, and has it all the same.
          await runner.act(tab, click(ref('Show password')));
          await runner.act(tab, click(await field()));
          await isWhole();
          const as = { name: 'shop-2', as: 'password' } as const;
          expect(await runner.save(tab, await field(), as)).toMatchObject({ kind: 'login' });
          // Something else can go in there, and that is an ordinary text.
          await runner.act(tab, { do: 'type', ref: await field(), text: 'green te', enter: false });
          await press('a');
          expect((await see(runner, tab)).page).toContain('green tea');
        },
      );

      it.for([
        ['/reveal?swap=textarea', 'maple-tr33house', 'Enter'],
        ['/reveal?type=number', '48151623', 'ArrowUp'],
      ] as const)(
        'knows the keys that change only some fields: %s',
        async ([path, value, key], { runner, vault }) => {
          vault.push({ name: 'shop', kind: 'login', sites: [site.host], value });
          const { tab, ref } = await visit(runner, site.origin + path);
          await runner.fill(tab, ref('Password'), 'shop');
          // Here it only sends it, or does nothing.
          await runner.act(tab, { do: 'press', key });
          await runner.act(tab, click(ref('Show password')));
          await runner.act(tab, click((await see(runner, tab)).ref('Password')));
          const no = 'The field has [secret: shop] in it';
          await expect(runner.act(tab, { do: 'press', key })).rejects.toThrow(no);
          expect(await runner.perform(tab, [{ do: 'press', key: 'Backspace' }])).toEqual({
            did: [],
            problem: expect.stringContaining(no),
          });
          expect((await see(runner, tab)).page).toMatch(/"Password".*: \[secret: shop\]$/m);
        },
      );

      it('leaves no part of a password in a field that is too short for it', async ({
        runner,
        vault,
      }) => {
        vault.push({ name: 'shop', kind: 'login', sites: [site.host], value: 'maple-tr33house' });
        const { tab, ref } = await visit(runner, `${site.origin}/reveal?short`);
        const filled = runner.fill(tab, ref('Password'), 'shop');
        await expect(filled).rejects.toMatchObject({ code: 'SITE_CHANGED' });
        const revealed = await runner.act(tab, click(ref('Show password')));
        expect(JSON.stringify([revealed, await runner.look(tab)])).not.toContain('maple');
      });

      it.for(['readonly', 'disabled'])(
        'saves a key that a page shows in a password field: %s',
        async (how, { runner, vault }) => {
          const { tab, ref } = await visit(runner, `${site.origin}/covered-key?how=${how}`);
          await runner.save(tab, ref('Key'), { name: 'covered', as: 'key' });
          expect(vault.at(-1)).toMatchObject({ kind: 'api_key', value: newKey });
        },
      );

      it('saves all of a new key, also when it begins with one that has a name', async ({
        runner,
        vault,
      }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/client-key`);
        await runner.save(undefined, 'h1', { name: 'client', as: 'key' });
        const made = await runner.act(tab, click(ref('Create token')));
        expect(made.now.join()).toMatch(/Token: \[hidden h2: 41 letters\]$/);
        await runner.save(undefined, 'h2', { name: 'token', as: 'key' });
        const [client, token] = vault.slice(-2);
        expect(client).toMatchObject({ name: 'client', value: newKeys.field });
        expect(token).toMatchObject({ name: 'token', value: `${newKeys.field}.${newKey}` });
        const { page } = await see(runner, tab);
        expect(page).toContain('Client key: [secret: client]');
        expect(page).toContain('Token: [secret: token]');
      });

      it('saves a new key in a page where someone signed in before', async ({ runner, vault }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/reveal`);
        await runner.act(tab, {
          do: 'type',
          ref: ref('Password'),
          text: 'hunter2222',
          enter: false,
        });
        await runner.act(tab, click(ref('Make a key')));
        await runner.save(tab, (await see(runner, tab)).ref('New key'), { name: 'new', as: 'key' });
        expect(vault.at(-1)).toMatchObject({ kind: 'api_key', value: newKey });
      });

      it('hides a new key wherever the page puts it, and lets no page add a line', async ({
        runner,
      }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/loud-key`);
        const goOn = click(ref('Go on'));
        const made = await runner.act(tab, click(ref('Make a key')));
        const stuck = await runner.act(tab, goOn).catch(String);
        const all = [made, stuck, await runner.look(tab), await runner.tabs()];
        expect(JSON.stringify(all)).not.toContain(newKey);
        expect(stuck).toMatch(/covered by "Copy \[hidden h1: 20 letters\] Copied"/);
        expect(made).toMatchObject({
          title: 'Your key [hidden h1: 20 letters]',
          url: `${site.origin}/loud-key?made=[hidden h1: 20 letters]`,
          notices: [
            expect.stringMatching(
              /^The page showed an alert.*h1: 20 letters\] Next: matcha ask yes$/,
            ),
            expect.stringMatching(/ hidden: h1\. To save it: matcha secret save h1 <name>/),
          ],
        });
      });

      it('gives each new key a number to save it by, however the page shows it', async ({
        runner,
        vault,
      }) => {
        const { tab, page: before, ref } = await visit(runner, `${site.origin}/new-keys`);
        expect(before).toContain('You are [hidden h1: 24 letters]');
        // Whoever wrote it knows it.
        const text = 'for-backend-2026-x7Kq9';
        const about = ref('What it is for');
        await runner.act(tab, { do: 'type', ref: about, text, enter: false });
        const made = await runner.act(tab, click(ref('Make keys')));
        const numbers = made.added.join('\n').match(/h\d+(?=: 20 letters\])/g) ?? [];
        expect(numbers.toSorted()).toEqual(['h2', 'h3', 'h4', 'h5', 'h6', 'h7']);
        expect(made.notices).toEqual([
          expect.stringMatching(
            /hidden: h2, h3, h4, h5, h6 and 1 more\. To save one, like h2: matcha secret save h2 <name>( --env env-\d+)?$/,
          ),
        ]);
        const shown = [made, await runner.look(tab)];
        expect(shown[1]?.notices).toEqual([]);
        const field = /\[(e\d+)\]: \[hidden (h\d+)/.exec(made.added.join('\n')) ?? [];
        const { html } = await runner.html(tab, field[1] ?? '');
        expect(html).toContain(`value="[hidden ${field[2]}: 20 letters]"`);
        expect((await runner.screenshot(tab)).hidden.toSorted()).toEqual([
          'h1',
          ...numbers.toSorted(),
        ]);

        const save = (number: string) =>
          runner.save(undefined, number, { name: `new-${number}`, as: 'key' });
        const [first = '', ...others] = numbers;
        await save(first);
        shown.push(await runner.look(tab));
        const page = shown.at(-1)?.lines?.join('\n') ?? '';
        const left = others.map((number) => `[hidden ${number}: 20 letters]`);
        for (const one of [text, orderId, `[secret: new-${first}]`, ...left]) {
          expect(page).toContain(one);
        }
        for (const number of others) await save(number);
        expect(vault.slice(1).map(({ value }) => value)).toEqual(Object.values(newKeys));
        for (const key of Object.values(newKeys)) expect(JSON.stringify(shown)).not.toContain(key);
        expect((await runner.screenshot(tab)).hidden).toContain('h1');
      });

      it('shows what is only an id when asked, but nothing that is called a secret', async ({
        runner,
      }) => {
        const { lines, notices, tab } = await runner.open(`${site.origin}/you`);
        expect(lines.join()).toContain('You are [hidden h1: 24 letters]');
        expect(notices.join()).toMatch(/If h1 is only an id, to see it: matcha show h1\b/);
        expect(await runner.show(['h1'])).toEqual([{ number: 'h1', value: accountId }]);
        // And it stays that way.
        const again = [
          await runner.look(tab),
          await runner.go(tab),
          await runner.open(`${site.origin}/you`),
        ];
        for (const seen of again) {
          expect(seen.lines.join()).toContain(accountId);
          expect(seen.notices).toEqual([]);
        }
        expect((await runner.screenshot(tab)).hidden).toEqual([]);
        await expect(runner.show(['h1'])).rejects.toMatchObject({ code: 'NOT_FOUND' });

        await runner.go(tab, `${site.origin}/new-key-box`);
        await expect(runner.show(['h2'])).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
          next: 'secret save h2 <name>',
        });
      });

      it('knows a key again on every page', async ({ runner }) => {
        const { tab, lines, notices } = await runner.open(`${site.origin}/new-key-box`);
        expect(lines.join()).toContain('Copy [hidden h1: 20 letters]');
        expect(notices.join()).toContain('matcha secret save h1 <name>');
        await runner.go(tab, `${site.origin}/list`);
        const all = [await runner.back(tab), await runner.open(`${site.origin}/new-key-box`)];
        for (const seen of all) {
          expect(seen.lines.join()).toContain('[hidden h1: 20 letters]');
          expect(seen.notices).toEqual([]);
        }
        // Also the quick way to look at one.
        const { lines: quick } = await runner.glance(`${site.origin}/new-key-box`, ['copy']);
        expect(quick.join()).toContain('Copy [hidden h1: 20 letters]');
      });

      it('leaves alone what the agent wrote by itself', async ({ runner }) => {
        const { lines, notices } = await runner.open(`${site.origin}/files/text?q=${accountId}`);
        expect(lines.join()).toContain(accountId);
        expect(notices).toEqual([]);
      });

      it('follows a new key to the tab that it opens in', async ({ runner, vault }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/new-key-tab`);
        const made = await runner.act(tab, click(ref('Make a key')));
        expect(made.tab).not.toBe(tab);
        expect(made.lines?.join()).toContain('Copy [hidden h1: 20 letters]');
        expect((await runner.screenshot(made.tab)).hidden).toEqual(['h1']);
        await runner.save(undefined, 'h1', { name: 'new-key', as: 'key' });
        expect(vault.at(-1)).toMatchObject({ value: newKeys.box, sites: [site.host] });
        expect((await runner.screenshot(made.tab)).hidden).toEqual(['new-key']);
      });

      it('covers a key in a picture before anyone looked at the page', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/later-key`);
        expect((await runner.screenshot(tab)).hidden).toEqual([]);
        await runner.act(tab, click(ref('Make a key')));
        // It came by itself, after the last look.
        let hidden: string[] = [];
        for (let times = 0; times < 50 && hidden.length === 0; times++) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          ({ hidden } = await runner.screenshot(tab));
        }
        expect(hidden).toEqual(['h1']);
        expect((await runner.look(tab)).lines.join()).toContain('[hidden h1: 20 letters]');
      });

      it('takes the keys out of a file, and saves them by number', async ({ runner, vault }) => {
        const address = `${site.origin}/files/credentials.csv`;
        const { files } = await runner.download(address, { most: MOST_BYTES });
        const [file] = files;
        expect(Buffer.from(file?.data ?? '', 'base64').toString()).toBe(
          'Access key ID,Secret access key\n[hidden h1: looks like an AWS key id],[hidden h2: 40 letters]\n',
        );
        expect(file).toMatchObject({ name: 'credentials.csv', hidden: ['h1', 'h2'] });
        for (const number of ['h1', 'h2']) {
          await runner.save(undefined, number, { name: `aws-${number}`, as: 'key' });
        }
        const values = vault.slice(1).map(({ value }) => value);
        expect(values).toEqual(newPair);
        expect(vault.at(-1)).toMatchObject({ sites: [site.host] });
      });

      it('gives one to a secret in data too, and takes the same for the same', async ({
        runner,
        vault,
      }) => {
        const url = `${site.origin}/api/people`;
        const answer = await runner.request({ url, method: 'GET', headers: [] });
        const { lines } = await runner.open(url);
        expect(answer.body).toContain('"access_token":"[hidden h1: 12 letters]"');
        expect(lines.join()).toContain('access_token: [hidden h1: 12 letters]');
        await runner.save(undefined, 'h1', { name: 'new-key', as: 'key' });
        expect(vault.at(-1)).toMatchObject({ value: 'tok-12345678', sites: [site.host] });
      });

      it('takes no number twice, also after a restart', async ({ start }) => {
        for (const number of ['h1', 'h2']) {
          const runner = await start('numbered');
          const { lines } = await runner.open(`${site.origin}/new-key-box`);
          expect(lines.join()).toContain(`Copy [hidden ${number}: 20 letters]`);
          await runner.stop();
        }
      });

      it('saves no key of another site, and none that a page made up', async ({ runner }) => {
        const as = { name: 'new-key', as: 'key' } as const;
        const page = `${site.origin}/frame?src=${other.origin}/new-key-box`;
        const { lines } = await runner.open(page);
        expect(lines.join()).toContain('Copy [hidden h1: 20 letters]');
        await expect(runner.save(undefined, 'h1', as)).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
        });
        await runner.open(`${site.origin}/show?q=[hidden h7: 20 letters]`);
        await expect(runner.save(undefined, 'h7', as)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await expect(runner.save(undefined, 'e7', as)).rejects.toMatchObject({ code: 'BAD_INPUT' });
      });

      it('hides a long secret before it cuts what is in the way', async ({ runner, vault }) => {
        const value = 'every-letter-of-this-long-secret-counts/'.repeat(3);
        vault.push({ name: 'long', kind: 'api_key', sites: [site.host], value });
        const { tab, ref } = await visit(runner, `${site.origin}/covered?say=${value}`);
        const stuck = await runner.act(tab, click(ref('Go on'))).catch(String);
        expect(stuck).toContain('covered by "[secret: long]');
        expect(stuck).not.toContain('every-letter');
      });

      it('hides one that goes over several lines, known or not', async ({ runner, vault }) => {
        const [first, last] = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 'short/end'];
        const key = (name: string) => [
          `-----BEGIN ${name}-----`,
          first,
          last,
          `-----END ${name}-----`,
        ];
        const show = async (lines: string[]) => {
          const shown = encodeURIComponent(lines.join('\n'));
          const { page } = await visit(runner, `${site.origin}/lines?say=${shown}`);
          expect(page).toContain('All of it');
          return page;
        };
        // In a runner, because this file would not be let through otherwise.
        const unknown = await show(key(['PRIVATE', 'KEY'].join(' ')));
        expect(unknown).not.toContain(last);
        const own = ['own words', first.toLowerCase(), last];
        expect(await show(own)).toContain(last);
        vault.push({ name: 'pem', kind: 'api_key', sites: [site.host], value: own.join('\n') });
        const known = await show(own);
        expect(known).toContain('[secret: pem]');
        expect(known).not.toContain(last);
      });

      it('fills a login or a key only into a password field', async ({ runner, vault }) => {
        vault.push({ name: 'key', kind: 'api_key', sites: [site.host], value: 'battery staple' });
        const { tab, ref } = await visit(runner, `${site.origin}/login`);
        for (const name of ['site-login', 'key']) {
          await expect(runner.fill(tab, ref('Username'), name)).rejects.toMatchObject({
            code: 'NOT_ALLOWED',
          });
        }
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

    describe('signing in', () => {
      it('takes one command, and the page is known from then on', async ({ runner, vault }) => {
        await expect(runner.signIn('site-login')).rejects.toMatchObject({
          code: 'NOT_FOUND',
          next: `open ${site.host}`,
        });
        const { tab, notices } = await runner.open(`${site.origin}/login?from=home`);
        const hint = `matcha sign-in site-login ${tab}`;
        expect(notices.join()).toContain(hint);
        expect((await runner.look(tab)).notices.join()).not.toContain(hint);
        // Being sent back to that page is what a login that ran out looks like.
        const back = await runner.go(tab, `${site.origin}/account`);
        expect(back.notices.join()).toContain(hint);
        const done = await runner.signIn('site-login', tab);
        expect(done).toMatchObject({
          title: 'Your account',
          signed_in: true,
          did: ['user name', 'password'],
        });
        expect(done).not.toHaveProperty('problem');
        expect(vault[0]?.page).toBe(`${site.origin}/login`);
        expect(await runner.signIn('site-login')).toMatchObject({ signed_in: true });
        expect(await runner.sites()).toMatchObject([
          { site: site.host, cookies: 1, storage: false, signed_in_with: 'site-login' },
        ]);
      });

      it('goes through several pages, and makes the code itself', async ({ runner, vault }) => {
        Object.assign(vault[0] ?? {}, { code: codeSeed });
        const { tab } = await runner.open(`${site.origin}/enter`);
        const done = await runner.signIn('site-login', tab);
        expect(done).toMatchObject({
          title: 'Your account',
          signed_in: true,
          did: ['user name', 'password', 'code'],
        });
        // The site takes every code only once.
        await runner.go(tab, `${site.origin}/enter`);
        expect(await runner.signIn('site-login', tab)).toMatchObject({ signed_in: true });
      });

      it('stops when the page wants something it does not have', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/enter`);
        expect(await runner.signIn('site-login', tab)).toMatchObject({
          title: 'Two steps',
          signed_in: false,
          did: ['user name', 'password'],
          problem: 'The page asks for a code, and site-login has none.',
          next: `ask help "Type the code for site-login" --tab ${tab} --live`,
        });
      });

      it('fills in a form that wants the code too, and hears a no', async ({ runner, vault }) => {
        const { tab } = await runner.open(`${site.origin}/enter-once`);
        // Without the code it would be a wrong try, so it is not sent.
        expect(await runner.signIn('site-login', tab)).toMatchObject({
          ...{ title: 'Sign in', signed_in: false, did: ['user name', 'password'] },
          next: `ask help "Type the code for site-login" --tab ${tab} --live`,
        });
        const { value } = vault[0] ?? {};
        Object.assign(vault[0] ?? {}, { code: codeSeed, value: 'not the password' });
        await runner.go(tab, `${site.origin}/enter-once`);
        expect(await runner.signIn('site-login', tab)).toMatchObject({
          title: 'Sorry',
          signed_in: false,
          problem: expect.stringContaining('did not work'),
        });
        expect(vault[0]).not.toHaveProperty('page');

        Object.assign(vault[0] ?? {}, { value });
        await runner.go(tab, `${site.origin}/enter-once`);
        expect(await runner.signIn('site-login', tab)).toMatchObject({
          title: 'Your account',
          signed_in: true,
          did: ['user name', 'password', 'code'],
        });
      });

      it('works on pages that only listen to their button', async ({ runner }) => {
        const { tab } = await runner.open(`${site.origin}/enter-app`);
        expect(await runner.signIn('site-login', tab)).toMatchObject({
          title: 'Your account',
          signed_in: true,
        });
      });

      it.for<[string, string, string[], string]>([
        ['a field that nobody explains', '/enter-odd', [], '"Company ID", "User name", "Password"'],
        ['a page for making an account', '/join', [], 'for making an account'],
        ['a field for a newsletter', '/letter', [], 'Nothing here clearly asks'],
        ['two buttons', '/enter-two', ['user name', 'password'], 'which button'],
        ['a look at the phone', '/enter-phone', ['user name', 'password'], 'Check your phone'],
        ['a page that says nothing', '/enter-quiet', ['user name', 'password'], 'that you are in'],
      ])('leaves it to the agent: %s', async ([, path, did, problem], { start, vault }) => {
        const { origin, host: own, seen, close } = await startTestSite();
        Object.assign(vault[0] ?? {}, { sites: [own] });
        const runner = await start();
        const { tab } = await runner.open(origin + path);
        expect(await runner.signIn('site-login', tab)).toMatchObject({
          ...{ signed_in: false, did, problem: expect.stringContaining(problem) },
        });
        const sent = seen.filter((line) => line.startsWith('POST') || line.includes('/two/'));
        expect(sent).toEqual(/phone|quiet/.test(path) ? [`POST ${path}`] : []);
        await close();
      });

      it('tries a password only once, and does not leave it behind', async ({ start, vault }) => {
        // A site of its own, to count what it was sent.
        const strict = await startTestSite();
        const wrong = { value: 'not the password', sites: [strict.host] };
        Object.assign(vault[0] ?? {}, wrong);
        const tryAt = async (path: string) => {
          const runner = await start();
          const { tab } = await runner.open(strict.origin + path);
          const done = await runner.signIn('site-login', tab);
          expect(done).toMatchObject({
            signed_in: false,
            problem: expect.stringContaining('was not accepted'),
            next: expect.stringContaining('ask help'),
          });
          expect(done.lines.join()).not.toContain('[secret:');
          expect(vault[0]).not.toHaveProperty('page');
        };
        await Promise.all(['/login', '/enter-app'].map(tryAt));
        expect(strict.seen.filter((line) => line === 'POST /login')).toHaveLength(2);
        await strict.close();
      });

      it('refuses on another site, and says when there is nothing to do', async ({ runner }) => {
        const wrong = await runner.open(`${other.origin}/login`);
        expect(wrong.notices).toEqual([]);
        await expect(runner.signIn('site-login', wrong.tab)).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
        });
        const { tab } = await runner.open(`${site.origin}/list`);
        expect(await runner.signIn('site-login', tab)).toMatchObject({
          signed_in: false,
          did: [],
          problem: expect.stringContaining('signed in already'),
        });
      });

      it('sets up one-time codes from the key a page shows', async ({ runner, vault }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/setup-codes`);
        const shown = await runner.act(tab, click(ref('Set up codes')));
        expect(shown.added.join()).toContain('[hidden h1: 19 letters]');
        const saved = await runner.save(undefined, 'h1', { name: 'site-login', as: 'code' });
        expect(saved).toMatchObject({ name: 'site-login', has: ['password', 'code'] });
        expect(vault[0]?.code).toEqual({ ...codeSeed, period: 30 });

        const field = ref('Code from your app');
        const filled = await runner.fill(tab, field, 'site-login', { code: true });
        expect(filled.added.join()).toContain('[secret: one-time code]');
        const all = JSON.stringify([shown, saved, filled, await runner.look(tab)]);
        expect(all).not.toMatch(/jbsw|y3dp|JBSW/);
        await expect(runner.fill(tab, field, 'site-login')).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
        });
      });
    });

    describe('passkeys', () => {
      it('are made and used only when the agent says so', async ({ runner, vault }) => {
        const { tab, ref } = await visit(runner, `${site.named}/passkeys`);
        const waiting = await runner.act(tab, click(ref('Sign in with a passkey')));
        expect(waiting.added.join()).toContain('Waiting for your passkey');

        await runner.go(tab, `${site.named}/passkeys`);
        const page = await see(runner, tab);
        // Browsers refuse passkeys to a tab that is not in front.
        await runner.open(`${site.origin}/list`);
        const more = { passkey: 'named' };
        const made = await runner.act(tab, click(page.ref('Make a passkey')), more);
        expect(made.added.join()).toContain('Passkey added');
        expect(made.notices).toEqual(['Made a passkey and saved it in named.']);
        expect(vault.at(-1)).toMatchObject({
          ...{ name: 'named', kind: 'login', sites: ['localhost'], username: 'sam' },
          passkeys: [{ site: 'localhost' }],
        });
        const used = await runner.act(tab, click(page.ref('Sign in with a passkey')), more);
        expect(used).toMatchObject({ title: 'Your account' });
        expect(used.notices).toEqual(['Used the passkey of named.']);
      });

      it('still work in another browser, and when signing in', async ({ start }) => {
        const first = await start();
        const { tab, ref } = await visit(first, `${site.named}/passkeys`);
        await first.act(tab, click(ref('Make a passkey')), { passkey: 'named' });

        const second = await start();
        const opened = await second.open(`${site.named}/passkeys`);
        const done = await second.signIn('named', opened.tab);
        expect(done).toMatchObject({ title: 'Your account', signed_in: true, did: ['passkey'] });
        // Some pages only ask when they open, which is before the agent can say so.
        await second.go(opened.tab, `${site.named}/passkeys?auto`);
        expect(await second.signIn('named', opened.tab)).toMatchObject({ did: ['passkey'] });
        // The site wants to see the counter go up, so what was used has to be saved.
        await second.go(opened.tab, `${site.named}/passkeys`);
        expect(await second.signIn('named', opened.tab)).toMatchObject({ signed_in: true });
      });

      it('say so when the page did not ask, and stay with their own site', async ({ runner }) => {
        const { tab, ref } = await visit(runner, `${site.origin}/list`);
        await expect(
          runner.act(tab, click(ref('Swap')), { passkey: 'new-one' }),
        ).resolves.toMatchObject({ notices: ['The page did not ask for a passkey.'] });
        const away = await visit(runner, `${other.origin}/passkeys`);
        await expect(
          runner.act(away.tab, click(away.ref('Make a passkey')), { passkey: 'site-login' }),
        ).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      });
    });

    describe('asking an API', () => {
      const echo = (more: object = {}) => ({
        url: `${site.origin}/api/echo`,
        method: 'GET',
        headers: ['Authorization: Bearer [secret: api]'],
        ...more,
      });
      const withKey = it.extend('vault', (): Secret[] => [
        { name: 'api', kind: 'api_key', sites: [site.host], value: newKey },
        { name: 'site-login', kind: 'login', sites: [site.host], value: password },
      ]);

      withKey(
        'puts the key in on the way out, and hides it on the way back',
        async ({ runner }) => {
          const { status, type, body } = await runner.request(echo());
          expect({ status, type }).toEqual({ status: 200, type: 'application/json' });
          expect(JSON.parse(body)).toMatchObject({
            key: 'Bearer [secret: api]',
            // This one is no secret: it is how you get the rest.
            next_page_token: 'page-2-of-the-list',
          });
          const url = `${site.origin}/api/echo?key=[secret: api]`;
          expect(await runner.request(echo({ url, headers: [] }))).toMatchObject({ status: 200 });
          const post = await runner.request(echo({ method: 'POST', body: '{"a":1}' }));
          expect(JSON.parse(post.body)).toMatchObject({
            ...{ method: 'POST', body: '{"a":1}', type: 'application/json' },
          });
        },
      );

      withKey('sends it nowhere else, and never where others may read it', async ({ runner }) => {
        for (const [wrong, code] of [
          [{ url: `${other.origin}/api/echo` }, 'NOT_ALLOWED'],
          [{ url: `${site.origin.replace('http:', 'ftp:')}/` }, 'NOT_ALLOWED'],
          [{ method: 'POST', body: 'see [secret: api]' }, 'NOT_ALLOWED'],
          [{ headers: ['X-Password: [secret: site-login]'] }, 'NOT_ALLOWED'],
          [{ headers: ['Authorization: Bearer [secret: nope]'] }, 'NOT_FOUND'],
          [{ headers: ['no colon here'] }, 'BAD_INPUT'],
          [{ headers: [`Host: ${other.host}`] }, 'NOT_ALLOWED'],
        ] as const) {
          const asked = runner.request(echo(wrong));
          await expect(asked, JSON.stringify(wrong)).rejects.toMatchObject({ code });
        }
        expect(other.seen.join()).not.toContain('/api/echo');
        const url = `${site.origin}/away?to=${other.origin}/api/echo`;
        expect(await runner.request(echo({ url }))).toMatchObject({
          status: 302,
          headers: { location: `${other.origin}/api/echo` },
        });
        expect(other.seen.join()).not.toContain('/api/echo');
      });
    });

    describe('copying an environment', () => {
      /** The same page under two names counts as two sites. */
      const fillUp = async (runner: Runner) => {
        for (const origin of [site.origin, site.named]) {
          const { tab } = await runner.open(`${origin}/keep`);
          expect(await runner.wait(tab, 'All kept', 5000)).toMatchObject({ found: true });
          await runner.close(tab);
        }
        await signIn(runner);
      };
      const kept = async (runner: Runner, origin: string) => {
        const { tab } = await runner.open(`${origin}/kept`);
        await runner.wait(tab, 'Kept:', 5000);
        const { lines } = await runner.look(tab);
        return /Kept:[^"]*/.exec(lines.join('\n'))?.[0].trim();
      };

      it('brings cookies, both kinds of storage, and logins', async ({ start }) => {
        const from = await start();
        await fillUp(from);
        expect(await host.copy(from, environment('copy-all'))).toEqual({ notices: [] });
        await from.stop();

        const to = await start('copy-all');
        expect(await to.tabs()).toEqual([]);
        expect((await to.open(`${site.origin}/account`)).title).toBe('Your account');
        for (const origin of [site.origin, site.named]) {
          expect(await kept(to, origin)).toMatch(/^Kept: kept=yes local .*database$/);
        }
        await to.stop();
        // And it is really its own: still there after a restart.
        expect(await kept(await start('copy-all'), site.named)).toMatch(/local .*database$/);
      });

      it('can bring only what belongs to some sites', async ({ start }) => {
        const from = await start();
        await fillUp(from);
        await host.copy(from, environment('copy-some'), ['localhost']);
        const to = await start('copy-some');
        expect(await to.sites()).toEqual([
          { site: site.named.slice(7), cookies: 1, storage: true },
        ]);
        expect(await kept(to, site.named)).toMatch(/^Kept: kept=yes local .*database$/);
        expect(await kept(to, site.origin)).toBe('Kept:');
        expect((await to.open(`${site.origin}/account`)).title).toBe('Sign in');
      });
    });

    it('remembers what a tab kept for itself', async ({ start }) => {
      const first = await start('tab-storage');
      const { tab } = await first.open(`${site.origin}/keep`);
      await first.stop();
      const second = await start('tab-storage');
      await second.go(tab, '/kept');
      await second.wait(tab, 'Kept:', 5000);
      expect((await second.look(tab)).lines.join()).toContain('kept=yes local session database');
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

    it.for(['/heavy', '/heavy?slow'])(
      'waits for a page that is still building itself: %s',
      async (path, { runner }) => {
        const { lines } = await runner.open(site.origin + path);
        expect(lines).toContainEqual(expect.stringMatching(/Part 1$/));
      },
    );

    it.for(['/fade', '/fade?after=60'])(
      'waits for a box that fades away: %s',
      async (path, { runner }) => {
        const { tab, ref } = await visit(runner, site.origin + path);
        const { gone } = await runner.act(tab, click(ref('Close')));
        expect(gone.join()).toContain('Are you sure?');
      },
    );

    it('answers with the page that it ends up on', async ({ runner }) => {
      const { tab, ref } = await visit(runner, `${site.origin}/one-moment`);
      const { title, url, lines, notices } = await runner.act(tab, click(ref('Order')));
      expect({ title, url, notices }).toEqual({
        ...{ title: 'Slow', url: `${site.origin}/slow?ms=300`, notices: [] },
      });
      expect(lines?.join()).toContain('Here at last');
    });

    it('waits for a site that takes long to answer', async ({ runner }) => {
      const { tab, ref } = await visit(runner, `${site.origin}/leads-on?to=/slow`);
      const done = await runner.act(tab, click(ref('Go on')));
      expect(done).toMatchObject({ title: 'Slow', notices: [] });
      expect(done.lines?.join()).toContain('Here at last');
    });

    it('is not stuck when a site never answers', async ({ runner }) => {
      const { tab, ref } = await visit(runner, `${site.origin}/leads-on?to=/never`);
      const done = await runner.act(tab, click(ref('Go on')));
      // Whoever thinks that it did not work, could order twice.
      expect(done.notices).toEqual([expect.stringMatching(/^This was done, but .* look t1/)]);
      expect(done).not.toHaveProperty('lines');
      const started = Date.now();
      expect(await runner.tabs()).toMatchObject([
        { tab, url: expect.stringContaining('/leads-on') },
      ]);
      expect(await runner.wait(tab, 'Go on', 300)).toMatchObject({ found: false });
      await goOn(runner, tab, started);
    });

    it('knows that a page got something, also when it is busy with it for long', async ({
      runner,
    }) => {
      const pay = async (how: (ref: (name: string) => string) => Action) => {
        const { tab, ref } = await visit(runner, `${site.origin}/busy?ms=6000`);
        return runner.act(tab, how(ref));
      };
      const [clicked, typed] = await Promise.all([
        pay((ref) => click(ref('Pay'))),
        pay((ref) => ({ do: 'type', ref: ref('Card'), text: '4242', enter: true })),
      ]);
      expect(clicked.added.join()).toContain('Paid');
      expect(typed.added.join()).toContain('Paid');
    });

    it('can leave a page that is stuck in its own code', async ({ runner }) => {
      const pages = [
        await visit(runner, `${site.origin}/busy`),
        await visit(runner, `${site.origin}/busy`),
      ];
      for (const { tab, ref } of pages) runner.act(tab, click(ref('Pay'))).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 500));
      const started = Date.now();
      expect(await runner.tabs()).toMatchObject([{ title: 'Busy' }, { title: 'Busy' }]);
      const [{ tab = '' } = {}] = pages;
      // The other one stays stuck, and should not be in the way when the browser stops.
      await goOn(runner, tab, started);
    });

    it('goes where someone wants to go, and not where the page before went by itself', async ({
      runner,
    }) => {
      const { tab, ref } = await visit(runner, `${site.origin}/restless`);
      await runner.act(tab, click(ref('Wait for it')));
      const { title } = await runner.go(tab, `${site.origin}/slow?ms=1500`);
      expect(title).toBe('Slow');
    });

    it('does not wait for a box from another site', async ({ runner }) => {
      const { lines, notices } = await runner.open(`${site.origin}/busy-box`);
      expect(lines.join()).toContain('All here');
      expect(notices).toEqual([]);
    });

    it('is as quick in a tab that is behind another', async ({ runner }) => {
      const { tab, ref } = await visit(runner, `${site.origin}/list`);
      await runner.open(site.origin);
      const swap = click(ref('Swap'));
      for (let times = 0; times < 3; times++) await runner.act(tab, swap);
      // Chromium only lets a tab fall asleep after it was behind for a while.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const started = Date.now();
      await runner.act(tab, swap);
      expect(Date.now() - started).toBeLessThan(1200);
    });

    it('says so when a page never finishes', async ({ runner }) => {
      const { tab, notices } = await runner.open(`${site.origin}/endless`);
      expect(notices).toEqual([expect.stringMatching(/still loading/)]);
      expect((await runner.look(tab)).notices).toEqual([]);
    });

    it('can be stopped twice', async ({ runner }) => {
      await Promise.all([runner.stop(), runner.stop()]);
      await runner.gone;
    });
  });
}
