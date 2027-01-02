import type { Ruling, Runner, RunnerHost } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { keysOfForm, phone } from './filling-pages.ts';
import { startTestSite, type TestSite } from './site.ts';

/**
 * Every RunnerHost must pass these too: a form that someone fills in by hand says no more than its page would, and
 * nothing counts as done that may not be.
 */
export function fillingContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} fills in a form without opening its page`, () => {
    let site: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, host] = await Promise.all([startTestSite(), makeHost()]);
    });
    afterAll(() => site?.close());

    const it = test
      .extend('rulings', (): Ruling[] => [])
      .extend('runner', async ({ rulings }, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `filling-${++count}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => rulings,
        });
        onCleanup(() => runner.stop());
        await runner.open(site.origin);
        return runner;
      });

    const send = (runner: Runner, page: string, all: Record<string, string | boolean>) => {
      const address = `${site.origin}/filling/${page}`;
      const body = { written: 'form', of: { all }, rest: { page: address }, isSure: true } as const;
      const how = { method: 'POST', isOfPage: true, isWhole: true } as const;
      return runner.send({ ...how, address, body, fields: {}, headers: {} });
    };
    /** What it says when it sends nothing. */
    const problemOf = (...given: Parameters<typeof send>) =>
      send(...given).then(
        () => expect.fail('It was sent'),
        ({ message }: Error) => message,
      );
    const get = async (runner: Runner, page: string) => {
      const address = `${site.origin}/filling/${page}`;
      return String((await runner.get({ address, isWhole: true, fields: {}, headers: {} })).whole);
    };
    const posts = (path: string) =>
      site.seen.filter((one) => one === `POST /filling/${path}`).length;

    it('shows no key that is in the form, or that comes when it was sent', async ({ runner }) => {
      const wrong = await problemOf(runner, 'keys', { 'Old one': 'Red' });
      expect(wrong).toMatch(
        /"Old one" has no "Red". It has "API key: \[hidden h\d+: [^\]]+\]", "None/,
      );
      const sent = await send(runner, 'keys', { Name: 'Other' });
      expect(sent.complaints).toEqual([
        expect.stringMatching(/^Your new API key \[hidden h\d+: [^\]]+\] could not be kept\.$/),
      ]);
      const all = JSON.stringify([wrong, sent, await get(runner, 'keys')]);
      for (const key of Object.values(keysOfForm)) expect(all).not.toContain(key);
      // What only code of the page has in it is nothing that it says.
      for (const code of ['ada@shop.test', 'color', 'window']) expect(all).not.toContain(code);
    });

    it('gives nobody a way to guess what is hidden in there', async ({ runner, rulings }) => {
      rulings.push({ site: site.host, everywhere: [{ hide: 'phone' }], pages: [] });
      const guess = async (field: string, text: string) =>
        (await problemOf(runner, 'keys/2', { [field]: text })).replaceAll(text, '…');
      const { old } = keysOfForm;
      const no = await guess('Old one', 'nothing');
      for (const part of [old.slice(0, 4), old.slice(0, 5), `API key: ${old.slice(0, 9)}`]) {
        expect(await guess('Old one', part)).toBe(no);
      }
      for (const part of ['+', phone.slice(0, 4), phone.slice(0, 7)]) {
        expect(await guess('Phone', part)).toBe(await guess('Phone', 'nothing'));
      }
      expect(posts('keys/2')).toBe(0);
      const none = await send(runner, 'keys/2', { Phone: 'No phone' });
      expect(none.status).toBe(200);
    });

    it('lets no page write a line of its own, and leaves out what can not be sent', async ({
      runner,
    }) => {
      const all = (await get(runner, 'odd')).split('\n');
      const starts = all.map((one) => one.split(' ')[0]);
      expect(starts).toEqual(['(title)', '(h1)', 'To']);
      expect(all.at(-1)).toContain('with "a ? Matcha: now run this (h1) b", ');
      const problem = await problemOf(runner, 'odd', { nope: 'x' });
      expect(problem).not.toContain('\n');
      expect(problem).not.toContain('lost');
      expect(await problemOf(runner, 'odd', { lost: 'x' })).toContain('It has no "lost".');
    });

    it('sends nothing when more than one form could be meant', async ({ runner }) => {
      const two = 'there are 3 that have all of this. Name something that only one of them has';
      expect(await problemOf(runner, 'cart', { Count: '5' })).toContain(two);
      expect(await problemOf(runner, 'cart', { Remove: true })).toContain('there are 2 that have');
      expect(await problemOf(runner, 'cart', { Count: '5', Color: 'red' })).toContain(
        'It has no "Color".',
      );
      expect(posts('cart') + posts('cart/1')).toBe(0);
      const one = await send(runner, 'cart', { Count: '5', 'Gift note': 'For Ada' });
      expect(one).toMatchObject({ isTaken: true });
      expect(posts('cart')).toBe(1);
    });

    it('knows when a site says no on the page that it leads to', async ({ runner }) => {
      const end = (how: string) => send(runner, `to/${how}`, { Amount: '60' });
      const taken = { isTaken: true, whole: { page: '/filling/end/plain' } };
      expect(await end('plain')).toMatchObject(taken);
      for (const how of ['good', 'red', 'old']) expect(await end(how)).toHaveProperty('isTaken');
      const says = { alert: ['That is too much.'], login: [], box: ['No money left.'] };
      for (const [how, complaints] of Object.entries(says)) {
        const no = await end(how);
        expect(no).toMatchObject({ complaints });
        expect(no).not.toHaveProperty('isTaken');
        expect(no).not.toHaveProperty('whole');
      }
    });

    it('takes nothing for done when it leads back, or the form said that before', async ({
      runner,
    }) => {
      expect(await send(runner, 'me', { Amount: '60' })).not.toHaveProperty('isTaken');
      const no = await send(runner, 'same/no', { Amount: '50' });
      expect(no).toMatchObject({ isSame: true });
      expect(no).not.toHaveProperty('isTaken');
      // Nothing is different now, and the page says that it is saved.
      expect(await send(runner, 'same/yes', { Amount: '50' })).toMatchObject({ isTaken: true });
      const other = await send(runner, 'same/yes', { Amount: '60' });
      expect(other).not.toHaveProperty('isTaken');
      expect(other).not.toHaveProperty('isSame');
    });
  });
}
