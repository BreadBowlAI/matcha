import { type Runner, type RunnerHost, type Secret, toHideOf } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: what people do with their eyes and a mouse. */
export function pointingContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} points at things`, () => {
    let site: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, host] = await Promise.all([startTestSite(), makeHost()]);
    });
    afterAll(() => site?.close());

    const key = 'kX7pQ2mN9rT4vW8zB3cD';
    const vault: Secret[] = [
      { name: 'shop-key', kind: 'api_key', sites: ['shop.test'], value: key },
    ];
    const it = test
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('runner', async ({}, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `pointing-${++count}`, settings: {} },
          secrets: async () => vault,
          toHide: async () => vault.flatMap(toHideOf),
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });
    const visit = async (runner: Runner, path: string) => {
      const { tab, lines } = await runner.open(`${site.origin}/pointing/${path}`);
      return { tab, page: lines.join('\n') };
    };
    const pageOf = async (runner: Runner, tab: string) => (await runner.look(tab)).lines.join('\n');
    const find = async (runner: Runner, tab: string, name: string) => {
      const found = await runner.find(tab, name, 'click', 0);
      return 'ref' in found ? found.ref : 'words' in found ? (found.words ?? '') : '';
    };

    it('moves the mouse when a button hides while someone types', async ({ runner }) => {
      const { tab } = await visit(runner, 'quiet');
      const title = await runner.find(tab, 'Title', 'set', 0);
      await runner.act(tab, {
        do: 'type',
        ref: 'ref' in title ? title.ref : '',
        text: 'Tea',
        enter: false,
      });
      await runner.act(tab, { do: 'click', ref: await find(runner, tab, 'Update') });
      expect(await pageOf(runner, tab)).toContain('Updated: Tea');
      // Nothing brings this one back.
      expect(await runner.find(tab, 'Archive', 'click', 0)).toMatchObject({ off: true });
    });

    it('sees what can be pressed when only people can tell', async ({ runner }) => {
      const { tab, page } = await visit(runner, 'unsaid');
      const names = [...page.matchAll(/button "([^"]+)"/g)].map(([, name]) => name);
      expect(names).toEqual([
        ...['terms', 'like', 'trash', 'like', 'trash'],
        ...['Reply', 'Forward', 'Follow', 'arrow left'],
      ]);
      const press = async (name: string) => {
        await runner.act(tab, { do: 'click', ref: await find(runner, tab, name) });
        return pageOf(runner, tab);
      };
      expect(await press('terms')).toMatch(/^Terms$/m);
      expect(await press('Sam Poe > trash')).toMatch(/^fa-solid fa-trash-2 Sam Poe$/m);
      expect(await press('Ada Low > like')).toMatch(/^like Ada Low$/m);
      expect(await press('Forward')).toMatch(/^forward$/m);
      expect(await press('Follow')).toMatch(/^Followed$/m);
      expect(await press('arrow left')).toMatch(/^svg$/m);
    });

    it('sees what opens a menu, when only a picture says so', async ({ runner }) => {
      const { tab, page } = await visit(runner, 'dots');
      expect(page.match(/button "kebab horizontal" \[e\d+\]/g)).toHaveLength(2);
      expect(page).toMatch(/menu.*Sort/);
      // That picture has no name, and the one in the menu is of something else.
      expect(page).toMatch(/button \[e\d+\]/);
      expect(page).not.toMatch(/Edit|pencil/);
      const ref = /button "kebab horizontal" \[(e\d+)\]/.exec(page)?.[1] ?? '';
      const { now } = await runner.act(tab, { do: 'click', ref });
      expect(now.join('\n')).toMatch(/menu .*menuitem "Edit" \[e\d+\]/);
    });

    it('leaves the page as it is', async ({ runner }) => {
      const { tab } = await visit(runner, 'unsaid');
      expect(await pageOf(runner, tab)).toMatch(/^As it was$/m);
    });

    it('presses an icon that changes when the mouse comes', async ({ runner }) => {
      const { tab } = await visit(runner, 'late-icon');
      await runner.act(tab, { do: 'click', ref: await find(runner, tab, 'Like') });
      expect(await pageOf(runner, tab)).toMatch(/^Pressed: like$/m);
    });

    it('knows where people can write, whatever the page calls it', async ({ runner }) => {
      const { tab, page } = await visit(runner, 'editors');
      const texts = {
        'Empty block': 'Sold 12 mugs',
        'Write a note': 'Ask Ada first',
        'Tell your story': 'It began in May',
        'Name of the page': 'Spring sale',
      };
      for (const [name, text] of Object.entries(texts)) {
        expect(page).toMatch(new RegExp(`textbox "${name}" \\[e\\d+\\]`));
        const found = await runner.find(tab, name, 'set', 0);
        const ref = 'ref' in found ? found.ref : '';
        await runner.act(tab, { do: 'type', ref, text, enter: false });
      }
      const now = await pageOf(runner, tab);
      for (const [name, text] of Object.entries(texts)) {
        expect(now).toMatch(new RegExp(`textbox "${name}".*: ${text}$`, 'm'));
      }
      // In a table it stays a cell, or nobody knows any more what it is the price of.
      expect(now.match(/textbox/g)).toHaveLength(4);
      await runner.act(tab, { do: 'click', ref: await find(runner, tab, 'Add one') });
      expect(await pageOf(runner, tab)).toMatch(/^Added$/m);
    });

    it('waits for a button that is grey, and presses it when it stays like that', async ({
      runner,
    }) => {
      const { tab } = await visit(runner, 'grey');
      const press = async (name: string) =>
        runner.act(tab, { do: 'click', ref: await find(runner, tab, name) });
      const title = await find(runner, tab, 'Title');
      await runner.act(tab, { do: 'type', ref: title, text: 'Tea', enter: false }, { quick: true });
      await press('Save');
      expect(await pageOf(runner, tab)).toMatch(/^Pressed: save\.$/m);
      await press('More');
      expect(await pageOf(runner, tab)).toMatch(/^Pressed: save\. more\.$/m);
    });

    it('says what is picked, and if anything changed at all', async ({ runner }) => {
      const { tab, page } = await visit(runner, 'sizes');
      expect(page).toMatch(/button "Small" \[pressed\] \[e\d+\]/);
      expect(page).toMatch(/button "Large" \[e\d+\]/);
      expect(page).toMatch(/link "Help" \[e\d+\]$/m);
      const press = async (name: string) =>
        runner.act(tab, { do: 'click', ref: await find(runner, tab, name) });
      const large = await press('Large');
      expect(large.now.join()).toMatch(/\+ button "Large"[^,]* \[pressed\]/);
      expect(large.untouched).toBeUndefined();
      expect(await press('Do nothing')).toMatchObject({ now: [], gone: [], untouched: true });
      const red = await press('Turn red');
      expect(red).toMatchObject({ now: [], gone: [] });
      expect(red.untouched).toBeUndefined();
    });

    it('says which field a form is waiting for, when the browser does not send it', async ({
      runner,
    }) => {
      const { tab } = await visit(runner, 'form');
      const press = async (name: string) =>
        runner.act(tab, { do: 'click', ref: await find(runner, tab, name) });
      const type = async (name: string, text: string, enter = false) => {
        const found = await runner.find(tab, name, 'set', 0);
        const ref = 'ref' in found ? found.ref : '';
        return runner.act(tab, { do: 'type', ref, text, enter });
      };
      expect((await type('Name', 'Ada')).refused).toBeUndefined();
      const because = 'The browser did not send this, because of the';
      const empty = `${because} textbox "#c320f6": Please fill out this field.`;
      expect((await press('Save')).refused).toBe(empty);
      expect((await type('Mail', 'ada', true)).refused).toContain(`${because} textbox "Mail": `);
      await type('Mail', 'ada@example.com');
      expect((await type('#c320f6', 'red', true)).refused).toBeUndefined();
      // It was sent, and is empty again for the next one.
      expect(await pageOf(runner, tab)).toContain('Saved red');
      // This one tells it on the page.
      const own = await press('Send');
      expect(own.refused).toBeUndefined();
      expect(own.now.join()).toContain('A note is missing');
    });

    it('drags one thing to another, and to a place', async ({ runner }) => {
      const { tab } = await visit(runner, 'board');
      const along = [await find(runner, tab, 'Buy tea'), await find(runner, tab, 'Done')];
      await runner.act(tab, { do: 'drag', along });
      const page = await pageOf(runner, tab);
      expect(page.indexOf('Write cards')).toBeLessThan(page.indexOf('Done'));
      expect(page.indexOf('Buy tea')).toBeGreaterThan(page.indexOf('Done'));
    });

    it('presses a place in the window, and draws along several', async ({ runner }) => {
      const { tab } = await visit(runner, 'paper');
      await runner.act(tab, { do: 'point', at: { x: 120, y: 80 } });
      expect(await pageOf(runner, tab)).toContain('Pressed 120 80');
      const along = [
        { x: 10, y: 200 },
        { x: 100, y: 20 },
        { x: 190, y: 210 },
      ];
      await runner.act(tab, { do: 'drag', along });
      expect(await pageOf(runner, tab)).toContain('Drawn from 10,200 to 190,210 over 20');
      const far = { do: 'point', at: { x: 9000, y: 10 } } as const;
      await expect(runner.act(tab, far)).rejects.toThrow(/at:9000,10 is outside of the window/);
    });

    it('carries nothing to another site, and no part of a key anywhere', async ({ runner }) => {
      const { tab, page } = await visit(runner, `key?q=${key}&other=${site.named}`);
      expect(page).not.toContain(key.slice(0, 9));
      const [first, notes, chat] = [20, 60, 100].map((y) => ({ x: 30, y })) as [
        Point,
        Point,
        Point,
      ];
      await expect(runner.act(tab, { do: 'drag', along: [first, chat] })).rejects.toMatchObject({
        code: 'NOT_ALLOWED',
        message: expect.stringMatching(/ to localhost:\d+, which is a page inside this one/),
      });
      await runner.act(tab, { do: 'click', ref: await find(runner, tab, 'Mark half') });
      await runner.act(tab, { do: 'drag', along: [first, notes] });
      const after = await pageOf(runner, tab);
      expect(after).toMatch(/textbox "Notes" \[e\d+\]$/m);
      expect(after).not.toContain(key.slice(0, 5));
    });
  });
}
type Point = { x: number; y: number };
