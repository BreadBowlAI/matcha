import type { Runner, RunnerHost } from '@matcha/core';
import type { Sending } from '@matcha/manifest';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: sending the form of a page, without opening that page. */
export function formsContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} sends the form of a page`, () => {
    let site: TestSite;
    /** Only for what someone fills in by hand. All of these run at the same time. */
    let other: TestSite;
    let host: RunnerHost;
    let count = 0;

    beforeAll(async () => {
      [site, other, host] = await Promise.all([startTestSite(), startTestSite(), makeHost()]);
    });
    afterAll(() => Promise.all([site?.close(), other?.close()]));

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
      // The key in it stands for itself. It was black already, and somebody still wants it to be that.
      expect(step?.body).toEqual({
        ...{ written: 'form', of: { all: { note: '{note}', kind: '5', press: 'save' } } },
        rest: { page: '/forms/teas/{id}/edit' },
      });
      expect(worked.kept?.[request]).toEqual({});
      expect(await runner.landed(tab, request, ['Saved'])).toEqual({
        ...{ url: `${site.origin}/forms/teas/12/edit?done`, isSeen: true },
      });
      expect(await runner.landed(tab, request, ['Saved', 'Lost'])).toMatchObject({ isSeen: false });
    });

    it('knows what was set there, and when nobody can know all of it', async ({ runner }) => {
      const { teas } = site.book;
      const tea = { name: 'Tamaryokucha', kind: '3', note: '', isSold: true };
      for (const id of ['80', '81']) teas.set(id, { ...tea });
      teas.set('82', { ...tea, goesWith: ['Milk'] });
      for (const id of ['85', '86']) teas.set(id, { ...tea, owner: 'bo' });
      const open = async (id: string) =>
        (await runner.open(`${site.origin}/forms/teas/${id}/edit`)).tab;
      const press = async (tab: string, name: string) => {
        const found = await runner.find(tab, name, 'click', 0);
        if ('ref' in found) await runner.act(tab, { do: 'click', ref: found.ref });
      };
      const sent = async (tab: string, id: string) => {
        await press(tab, 'Save');
        const { ways, sent, kept, lists, filled } = await runner.workOut(tab, { id }, {});
        const [request = ''] = sent;
        const way = ways.find(({ requests }) => requests.includes(request));
        const { body } = (way?.steps.at(-1) ?? {}) as Partial<Sending>;
        const about = { kept: kept?.[request], lists: lists?.[request], filled: filled?.[request] };
        return { body, ...about };
      };
      const all = (fields: object) => ({ of: { all: { press: 'save', ...fields } } });

      const off = await open('80');
      await press(off, 'More');
      await press(off, 'Sold out');
      expect(await sent(off, '80')).toMatchObject({ body: all({ sold: [] }), kept: {}, lists: {} });
      expect(teas.get('80')).toMatchObject({ isSold: false });

      // This could be a list that the site made itself, and nobody can see what it has set.
      const odd = await open('81');
      await press(odd, 'Count it');
      expect(await sent(odd, '81')).toMatchObject({
        body: all({}),
        kept: { kind: '3', sold: 'on' },
      });

      // One more for a list is all of that list, so it says what was in there.
      const more = await open('82');
      await press(more, 'Honey');
      const body = all({ 'with[]': ['Milk', 'Honey'] });
      expect(await sent(more, '82')).toMatchObject({
        body,
        lists: { 'with[]': 'Milk' },
        filled: [],
      });

      // Nobody has set this, and it is not in what the site sent for the page. Another one can belong to someone else.
      for (const [id, thing] of [
        ['85', 'Sold out'],
        ['86', 'Count it'],
      ] as const) {
        const own = await open(id);
        await press(own, thing);
        expect(await sent(own, id)).toMatchObject({ filled: ['owner'] });
      }
    });

    it('leaves out a draft when all that was set is in the form too', async ({ runner }) => {
      const tea = { name: 'Kabusecha', kind: '3', note: '', isSold: false, hasDrafts: true };
      for (const id of ['83', '84']) site.book.teas.set(id, { ...tea });
      const sentFor = async (id: string, names: string[]) => {
        const { tab } = await runner.open(`${site.origin}/forms/teas/${id}/edit`);
        const note = await runner.find(tab, 'Note', 'set', 0);
        const ref = 'ref' in note ? note.ref : '';
        await runner.act(tab, { do: 'type', ref, text: 'Two minutes', enter: false });
        for (const name of names) {
          const found = await runner.find(tab, name, 'click', 0);
          if ('ref' in found) await runner.act(tab, { do: 'click', ref: found.ref });
        }
        const { sent } = await runner.workOut(tab, { id, note: 'Two minutes' }, {});
        const all = await runner.requests(tab);
        return all.filter(({ request }) => sent.includes(request)).map(({ url }) => url);
      };
      const drafts = `${site.origin}/forms/drafts`;
      expect(await sentFor('83', ['Save'])).toEqual([`${site.origin}/forms/teas/83/edit`]);
      // The form does not say that it has a star now.
      const all = [drafts, drafts, drafts, `${site.origin}/forms/teas/84/edit`];
      expect(await sentFor('84', ['Starred', 'Save'])).toEqual(all);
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

    it('comes from where a browser would come from', async ({ runner }) => {
      // Someone who has the address of a form comes from nowhere, and what is sent comes from that form.
      const landed = `${site.origin}/forms/cups?from=/forms/cups/new`;
      const { tab, request } = await saved(runner, '/forms/cups/new', { Cup: 'Blue' }, {});
      expect((await runner.landed(tab, request, []))?.url).toBe(landed);
      const { landed: same } = await send(runner, { cup: 'Red' }, { to: '/forms/cups/new' });
      expect(same?.url).toBe(landed);
    });

    it('reads what came back when that is only a piece of a page', async ({ runner }) => {
      const { tab, lines } = await runner.open(`${site.origin}/forms/shelf/new`);
      const ref = (name: string) =>
        /\[(e\d+)\]/.exec(lines.find((one) => one.includes(`"${name}"`)) ?? '')?.[1] ?? name;
      await runner.act(tab, { do: 'type', ref: ref('Title'), text: 'Cups & pots', enter: false });
      await runner.act(tab, { do: 'click', ref: ref('Add it') });
      const { ways, sent } = await runner.workOut(tab, { title: 'Cups & pots' }, {});
      expect(await runner.landed(tab, sent[0] ?? '', [])).toMatchObject({
        words: ['added', 'cups', 'pots'],
      });
      const step = ways[0]?.steps.at(-1) as Sending;
      const address = `${site.origin}${step.address}`;
      const body = { written: 'form', of: { all: { title: 'Jars' } } } as const;
      expect(await runner.send({ ...step, address, body })).toMatchObject({
        landed: { words: ['added', 'jars'] },
      });
      const { landed, instead } = await runner.send({ ...step, address, body });
      expect(landed?.words).toContain('already');
      expect(instead).toContain('There is one already');
    });

    it('sees if what was sent is on the page that it leads to', async ({ runner }) => {
      await runner.open(site.origin);
      const made = { name: 'Lapsang & co', kind: '8' };
      const landed = async (words: string[], sent?: string[]) =>
        (await send(runner, made, { to: '/forms/teas/new' }, { words, sent })).landed;
      expect(await landed(['Saved'], ['lapsang  & co'])).toMatchObject({
        isSeen: false,
        isThere: true,
      });
      expect(await landed(['Saved'], ['Lapsang & co', 'Keemun'])).toMatchObject({ isThere: false });
      // Nothing was asked, so there is nothing to say.
      expect(await landed(['Saved'], [])).not.toHaveProperty('isThere');
      expect(await landed(['Saved'])).not.toHaveProperty('isThere');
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
      site.book.ways.set('15', 'says a key');
      const { url = '' } = (await sent('e')) ?? {};
      expect(url).toMatch(/edit\?done=?&token=/);
      expect(url).not.toContain('q8Zr');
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

    /** The way that someone writes it, who has only seen the page. */
    const fillIn = (
      runner: Runner,
      page: string,
      all: Record<string, string | boolean | string[]>,
    ) => {
      const address = `${other.origin}/forms${page}`;
      const body = { written: 'form', of: { all }, rest: { page: address }, isSure: true } as const;
      const how = {
        method: 'POST',
        isOfPage: true,
        isWhole: true,
        fields: {},
        headers: {},
      } as const;
      return runner.send({ ...how, address, body });
    };

    it('fills in a form by the names that the page shows', async ({ runner }) => {
      await runner.open(other.origin);
      const changed = { 'kind:': 'white', Note: 'Say "hi" & wait', 'Sold out': true };
      expect(await fillIn(runner, '/teas/14/edit', changed)).toMatchObject({
        ...{ status: 200, isTaken: true },
        whole: { page: '/forms/teas/14/edit', title: 'Sencha' },
      });
      const tea = { name: 'Sencha', kind: '8', note: 'Say "hi" & wait' };
      expect(other.book.teas.get('14')).toEqual({ ...tea, isSold: true });
      // What the site calls it is right too. And something can be taken away.
      const off = { kind: '3', 'Sold out': false };
      expect(await fillIn(runner, '/teas/14/edit', off)).toMatchObject({ isTaken: true });
      expect(other.book.teas.get('14')).toEqual({ ...tea, kind: '3', isSold: false });
      const made = await fillIn(runner, '/teas/new', { Name: 'Hojicha', Kind: 'Green' });
      // That page is another one, and a site can say there what it did not take.
      expect(made).toMatchObject({ leadsOn: true, isShown: true, whole: { title: 'Your tea' } });
    });

    it('says what a form has, and sends nothing, when something is not in there', async ({
      runner,
    }) => {
      await runner.open(other.origin);
      const posts = () => other.seen.filter((one) => one.startsWith('POST /forms/teas/11')).length;
      const wrong = async (all: Record<string, string>) =>
        fillIn(runner, '/teas/11/edit', all).then(
          () => 'sent',
          (error: Error) => error.message,
        );
      const has =
        'It has "Name", "Kind" ("Green", "Black", "White", "---------"), "Note", "Sold out".';
      expect(await wrong({ Note: 'x', Comment: 'y' })).toBe(
        `Nothing was sent. The form on /forms/teas/11/edit: It has no "Comment". ${has}`,
      );
      expect(await wrong({ Kind: 'Red' })).toContain(
        '"Kind" has no "Red". It has "Green", "Black"',
      );
      const address = `${other.origin}/forms/teas/11/edit`;
      const { whole } = await runner.get({ address, isWhole: true, fields: {}, headers: {} });
      const all = String(whole).split('\n');
      expect(all[0]).toBe('(title)  Gyokuro');
      const step = 'send("/forms/teas/11/edit", { … })';
      expect(all.at(-1)).toBe(
        `To fill in a form there and send it: ${step}, with ${has.slice('It has '.length, -1)}`,
      );
      await expect(fillIn(runner, '/labels/new', { Title: 'x' })).rejects.toThrow(
        'has no form that can be sent without its code, so nothing was sent.',
      );
      expect(posts()).toBe(0);
    });

    it('does not say that it worked when the form comes back', async ({ runner }) => {
      await runner.open(other.origin);
      const answer = await fillIn(runner, '/teas/16/edit', { Name: '' });
      expect(answer).toMatchObject({ status: 200, remarks: ['Fill in all of it.'] });
      expect(answer).not.toHaveProperty('isTaken');
      expect(answer).not.toHaveProperty('whole');
      other.book.ways.set('16', 'only says so');
      expect(await fillIn(runner, '/teas/16/edit', { Note: 'x' })).not.toHaveProperty('isTaken');
    });

    it('knows that it was taken when the page shows it now, and its form is empty again', async ({
      runner,
    }) => {
      await runner.open(other.origin);
      const note = { Note: 'Warm the\npot  first' };
      const taken = { isTaken: true, whole: { page: '/forms/notes', title: 'Notes' } };
      expect(await fillIn(runner, '/notes', note)).toMatchObject(taken);
      // It was there before, and now it is there once more.
      expect(await fillIn(runner, '/notes', note)).toMatchObject(taken);
      const lost = await fillIn(runner, '/notes', { Note: 'Lost on the way' });
      expect(lost).not.toHaveProperty('isTaken');
      const bad = await fillIn(runner, '/notes', { Note: 'Bad one' });
      expect(bad).toMatchObject({ remarks: ['That is a bad note.'] });
      expect(bad).not.toHaveProperty('isTaken');
      expect(other.book.notes).toHaveLength(3);
    });

    it('says what page it is on, also when the site answers with data', async ({ runner }) => {
      await runner.open(other.origin);
      const made = async (Mug: string) => (await fillIn(runner, '/mugs/new', { Mug })).whole;
      expect(await made('Tall')).toEqual({
        page: '/forms/mugs/3',
        redirect: '/forms/mugs/3?new=1',
      });
      expect(await made('Wide')).toEqual({ page: '/forms/mugs/new', ok: true });
      expect(await made('Far')).toMatchObject({ page: '/forms/mugs/new' });
      expect(await made('Own')).toEqual({ page: 'mine' });
      expect(await made('Flat')).toEqual({ page: '/forms/mugs/new' });
    });

    it('presses the button that someone says, and goes to no other site', async ({ runner }) => {
      await runner.open(other.origin);
      const notes = { State: 'today', notes: 'Call them', 'It is a gift': false, Speed: 'Fast' };
      await expect(fillIn(runner, '/orders/7/edit', notes)).rejects.toThrow(
        'It has more than one button: "Close it", "Save". Say which one',
      );
      await expect(
        fillIn(runner, '/orders/7/edit', { ...notes, Name: 'Ada', Save: true }),
      ).rejects.toThrow('It calls more than one thing "Name". Say which one: "first", "last".');
      await expect(fillIn(runner, '/orders/7/edit', { State: 'sent', Save: true })).rejects.toThrow(
        '"State *" has no "sent". It has "New", "Sent today", "Sent back".',
      );
      await expect(fillIn(runner, '/orders/8/edit', { ...notes, Save: true })).rejects.toThrow(
        'it goes to other.test, and Matcha does not go there.',
      );
      expect(other.book.orders).toEqual([]);
      const done = await fillIn(runner, '/orders/7/edit', { ...notes, Save: true });
      expect(done).toMatchObject({ leadsOn: true, whole: { page: '/forms/orders/7' } });
      const [sent = ''] = other.book.orders;
      const parts = [...sent.matchAll(/name="([^"]+)"\r\n\r\n(.*)\r\n/g)];
      expect(parts.map(([, name, value]) => `${name}=${value}`)).toEqual([
        ...['order[state]=2', 'order[notes]=Call them', 'order[gift]=0', 'speed=f'],
        ...['first=', 'last=', 'status=keep'],
      ]);
      expect(other.book.orders).toHaveLength(1);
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
