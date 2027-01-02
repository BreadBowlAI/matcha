import type { Ruling, Runner, RunnerHost } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { errors, keysOfForm, noes, phone, remarksOf, saysYes, yeses } from './filling-pages.ts';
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
      expect(wrong).toMatch(/"Old one" has no "Red". It has "API key: \[hidden: [^\]]+\]", "None/);
      const sent = await send(runner, 'keys', { Name: 'Other' });
      expect(sent.remarks).toEqual([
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
      // It is the same when someone says where it goes.
      const change = { of: { all: { Count: '5' } }, rest: { page: `${site.origin}/filling/cart` } };
      const body = { written: 'form', ...change, isSure: true } as const;
      const how = { method: 'POST', address: `${site.origin}/filling/cart`, headers: {} } as const;
      await expect(runner.send({ ...how, body, fields: {} })).rejects.toThrow(two);
      expect(posts('cart') + posts('cart/1')).toBe(0);
      const one = await send(runner, 'cart', { Count: '5', 'Gift note': 'For Ada' });
      expect(one).toMatchObject({ status: 200 });
      expect(posts('cart')).toBe(1);
    });

    it('takes nobody for somebody else when what tells them apart is hidden', async ({
      runner,
      rulings,
    }) => {
      const three = 'there are 3 that have all of this.';
      expect(await problemOf(runner, 'people', { Remove: true })).toContain(three);
      rulings.push({ site: site.host, everywhere: [{ hide: 'email' }], pages: [] });
      expect(await problemOf(runner, 'people', { Remove: true })).toContain(three);
      expect(posts('people')).toBe(0);
    });

    it('does not say if someone has guessed what is hidden', async ({ runner, rulings }) => {
      rulings.push({ site: site.host, everywhere: [{ hide: 'phone' }], pages: [] });
      const only = { sites: [site.host], isStrict: true, wrote: '' };
      const guess = async (how: string, Phone: string, Note = '') => {
        const address = `${site.origin}/filling/number/${how}`;
        const all = Note ? { Phone, Note } : { Phone };
        const body = {
          written: 'form',
          of: { all },
          rest: { page: address },
          isSure: true,
        } as const;
        const send = { method: 'POST', isOfPage: true, fields: {}, headers: {} } as const;
        return runner.send({ ...send, address, body }, {}, { ...only });
      };
      for (const how of ['same', 'back', 'away']) {
        for (const note of ['', `A note for ${how}`]) {
          const [right, wrong] = [
            await guess(how, phone, note && `${note} 1`),
            await guess(how, '+1 415 555 0199', note && `${note} 2`),
          ];
          expect(right, `${how} ${note}`).toEqual(wrong);
        }
      }
    });

    it('shows no key that what came is called by', async ({ runner }) => {
      const sent = await send(runner, 'named', { Note: 'For Ada' });
      expect(sent.instead).toMatch(/^Your API key: \[hidden/);
      expect(JSON.stringify(sent)).not.toContain(keysOfForm.made);
    });

    it('fills in what has only a name that looks like a secret', async ({ runner }) => {
      const name = 'answers[3f2504e0-4f89-41d3-9a0c-0305e82c3301]';
      const sent = await send(runner, 'quiz', { [name]: 'Forty two' });
      expect(sent).toMatchObject({ leadsOn: true, isShown: true });
    });

    it('gives no number to what nobody gets to see', async ({ runner }) => {
      const numberOf = async () => Number(/\[hidden h(\d+)/.exec(await get(runner, 'fresh'))?.[1]);
      const first = await numberOf();
      expect(first).toBeGreaterThan(0);
      // With a thousand of them, the keys that an agent has seen would have none any more.
      for (const note of ['One', 'Two', 'Three']) await send(runner, 'token', { note });
      expect(await numberOf()).toBe(first + 1);
    });

    it('calls it done when its page has it, and says what the site says', async ({ runner }) => {
      for (const how of Object.keys(yeses)) {
        const sent = await send(runner, `kept/${how}`, { Amount: '60' });
        expect(sent, how).toMatchObject({ isTaken: true, whole: { page: `/filling/kept/${how}` } });
        expect(sent.remarks, how).toEqual(saysYes[how] && [saysYes[how]]);
      }
      // Next to a button, and as another way to write the same number.
      expect(await send(runner, 'rows', { Note: 'For Ada' })).toMatchObject({ isTaken: true });
      expect(await send(runner, 'price', { Amount: '5' })).toMatchObject({ isTaken: true });
      expect(await send(runner, 'price/code', { Amount: '007' })).not.toHaveProperty('isTaken');
    });

    it('never calls it done when only another page has it', async ({ runner }) => {
      const note = { Note: 'For Ada' };
      const made = await send(runner, 'made', note);
      expect(made).toMatchObject({ leadsOn: true, isShown: true, whole: { title: 'Order 1' } });
      for (const how of Object.keys(noes)) {
        const sent = await send(runner, `to/${how}`, note);
        // It can be right, and it can be wrong. So it goes on, and says where that led.
        expect(sent, how).toMatchObject({
          ...{ leadsOn: true, instead: 'What came of it' },
          ...{ whole: { page: `/filling/end/${how}` }, remarks: remarksOf[how] ?? [] },
        });
        expect(sent, how).not.toHaveProperty('isTaken');
        const isShown = ['sure', 'list', 'used', 'status'].includes(how) || undefined;
        expect(sent.isShown, how).toBe(isShown);
      }
      for (const how of Object.keys(errors)) {
        for (const page of [`to/${how}`, `kept/${how}/no`, `ask/${how}`]) {
          const sent = await send(runner, page, page.startsWith('kept') ? { Amount: '60' } : note);
          expect(sent.remarks, page).toEqual([expect.stringMatching(/^No money left\./)]);
          for (const none of ['isTaken', 'leadsOn', 'whole']) {
            expect(sent, page).not.toHaveProperty(none);
          }
        }
      }
      expect((await send(runner, 'to/login', note)).asksPassword).toBe(true);
      expect((await send(runner, 'to/old', note)).remarks).toEqual([]);
      const long = (await send(runner, 'to/long', note)).remarks?.[0] ?? '';
      expect(long.length).toBeLessThan(400);
    });

    it('says what there is when it comes back to the form', async ({ runner }) => {
      const none = (sent: object, ...names: string[]) => {
        for (const name of names) expect(sent).not.toHaveProperty(name);
      };
      // Nothing is in there, and nothing is said.
      none(await send(runner, 'me', { Amount: '60' }), 'isTaken', 'leadsOn', 'isSame');
      none(await send(runner, 'ask/plain', { Note: 'Hello' }), 'isTaken', 'leadsOn');
      // Only the page that came has it in it.
      none(await send(runner, 'back', { Amount: '60' }), 'isTaken', 'leadsOn');
      // It was the same before, so that shows nothing.
      const same = await send(runner, 'kept/notice/no', { Amount: '50' });
      expect(same).toMatchObject({
        ...{ isSame: true, leadsOn: true },
        remarks: ['Your card was declined.'],
      });
      none(same, 'isTaken');
      const said = await send(runner, 'ask/toast', { Note: 'Hello' });
      expect(said).toMatchObject({ leadsOn: true, remarks: ['Saved.'] });
      const other = await send(runner, 'thanks', { note: 'Hello' });
      expect(other).toMatchObject({ leadsOn: true, whole: { page: '/filling/thanks' } });
      none(other, 'isTaken');
    });
  });
}
