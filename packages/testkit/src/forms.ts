import type { Runner, RunnerHost } from '@matcha/core';
import type { Sending } from '@matcha/manifest';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: sending the form of a page, without opening that page. */
export function formsContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} sends the form of a page`, () => {
    let site: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, host] = await Promise.all([startTestSite(), makeHost()]);
    });
    afterAll(() => site?.close());

    const it = test
      // biome-ignore lint/correctness/noEmptyPattern: Vitest wants to see the braces.
      .extend('runner', async ({}, { onCleanup }) => {
        const runner = await host.start({
          environment: { tenant: 'local', id: `forms-${++count}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    /** Fills in some of a form, presses Save, and works out what was sent. */
    async function saved(
      runner: Runner,
      path: string,
      texts: Record<string, string>,
      values: Record<string, string>,
      kind?: string,
    ) {
      const { tab, lines } = await runner.open(`${site.origin}${path}`);
      const ref = (label: string) => {
        const line = lines.find((one) => one.includes(`"${label}"`)) ?? '';
        return /\[(e\d+)\]/.exec(line)?.[1] ?? label;
      };
      for (const [label, text] of Object.entries(texts)) {
        await runner.act(tab, { do: 'type', ref: ref(label), text, enter: false });
      }
      if (kind) await runner.act(tab, { do: 'choose', ref: ref('Kind'), option: kind });
      await runner.act(tab, { do: 'click', ref: ref('Save') });
      const worked = await runner.workOut(tab, values, {});
      const [request = ''] = worked.sent;
      return { tab, worked, request, step: worked.ways[0]?.steps.at(-1) as Sending | undefined };
    }

    /** For another one, without a page. */
    const send = (
      runner: Runner,
      fields: Record<string, string>,
      { to, page = to }: { to: string; page?: string },
      how?: Parameters<Runner['send']>[1],
    ) =>
      runner.send(
        {
          ...{ method: 'POST', address: `${site.origin}${to}`, fields: {}, headers: {} },
          body: { written: 'form', of: { all: fields }, rest: { page: `${site.origin}${page}` } },
        },
        how,
      );

    it('sees what someone changed in it, and leaves the rest to the page', async ({ runner }) => {
      const note = 'Say "hi" & wait';
      const values = { id: '12', note };
      const { tab, worked, request, step } = await saved(
        ...[runner, '/forms/teas/12/edit', { Note: note }, values, 'Black'],
      );
      // The key in it stands for itself, and that it was black already can't be seen here.
      expect(step?.body).toEqual({
        ...{ written: 'form', of: { all: { note: '{note}', press: 'save' } } },
        rest: { page: '/forms/teas/{id}/edit' },
      });
      expect(worked.kept?.[request]).toMatchObject({ name: 'Assam', kind: '5', sold: 'on' });
      expect(await runner.landed(tab, request, ['Saved'])).toEqual({
        ...{ url: `${site.origin}/forms/teas/12/edit?done`, isSeen: true },
      });
      expect(await runner.landed(tab, request, ['Saved', 'Lost'])).toMatchObject({ isSeen: false });
    });

    it('sends the form as that page has it now, with only this changed', async ({ runner }) => {
      await runner.open(site.origin);
      const to = '/forms/teas/14/edit';
      const before = site.book.teas.get('14');
      const answer = await send(runner, { name: 'Sencha of May' }, { to }, { words: ['Saved'] });
      expect(answer).toMatchObject({ status: 200, landed: { isSeen: true } });
      expect(answer.landed?.url).toBe(`${site.origin}${to}?done`);
      expect(site.book.teas.get('14')).toEqual({ ...before, name: 'Sencha of May' });
      const made = { name: 'Houjicha', kind: '8', note: 'a\nb' };
      const more = await send(runner, made, { to: '/forms/teas/new' });
      // This leads on to another page, so there is no form there to look at once more.
      expect(more.landed).not.toHaveProperty('isKept');
      const id = more.landed?.url.split('/').at(-1) ?? '';
      expect(site.book.teas.get(id)).toEqual({ ...made, isSold: false });
    });

    it('looks if it is in the form now, whatever the page says', async ({ runner }) => {
      await runner.open(site.origin);
      const to = '/forms/teas/15/edit';
      const how = { words: ['Saved'] };
      const sent = async (note: string) =>
        (await send(runner, { note, press: 'save' }, { to }, how)).landed;
      expect(await sent('a\nb ')).toMatchObject({ isSeen: true, isKept: true });
      site.book.ways.set('15', 'tells another one');
      expect(await sent('c')).toMatchObject({ isSeen: false, isKept: true });
      site.book.ways.set('15', 'only says so');
      expect(await sent('d')).toMatchObject({ isSeen: true, isKept: false });
    });

    it('sends nothing when the page does not have that form, or has something else in it', async ({
      runner,
    }) => {
      await runner.open(site.origin);
      const posts = () => site.seen.filter((one) => one.startsWith('POST /forms/teas/13')).length;
      const to = '/forms/teas/13/edit';
      const same = { kind: '3' };
      expect(await send(runner, { note: 'x' }, { to }, { same })).toMatchObject({ isOther: true });
      const lost = { same: { color: '' } };
      expect(await send(runner, { note: 'x' }, { to }, lost)).toMatchObject({ isOther: true });
      await expect(
        send(runner, { note: 'x' }, { to, page: '/forms/teas/15/edit' }),
      ).rejects.toThrow(
        '/forms/teas/15/edit has no form for /forms/teas/13/edit, so nothing was sent.',
      );
      await expect(
        send(runner, { note: 'x' }, { to, page: '/forms/teas/99/edit' }),
      ).rejects.toThrow('answered 404, so there is no form, and nothing was sent.');
      expect(posts()).toBe(0);
      const right = { same: { kind: '5' } };
      expect(await send(runner, { note: 'x' }, { to }, right)).not.toHaveProperty('isOther');
      expect(posts()).toBe(1);
    });

    it('does not take it for done when the site shows the form again', async ({ runner }) => {
      await runner.open(site.origin);
      const answer = await send(runner, { name: '' }, { to: '/forms/teas/16/edit' });
      // It answers with a page, and only who reads that knows what it means.
      expect(answer).toMatchObject({ status: 200, instead: 'Keemun' });
      expect(site.book.refused).toBe(1);
      expect(answer.landed).toBeUndefined();
    });
  });
}
