import type { Runner, RunnerHost } from '@matcha/core';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { LONG_SECRET } from './sending-pages.ts';
import { startTestSite, type TestSite } from './site.ts';

/** Every RunnerHost must pass these too: sending something to a site, without a page. */
export function sendingContract(name: string, makeHost: () => Promise<RunnerHost>): void {
  describe.concurrent(`${name} sends things`, () => {
    let site: TestSite;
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
          environment: { tenant: 'local', id: `sending-${++count}`, settings: {} },
          secrets: async () => [],
          toHide: async () => [],
          keep: async () => {},
          manifests: async () => [],
        });
        onCleanup(() => runner.stop());
        return runner;
      });

    type Wanted = Parameters<Runner['send']>[0];
    const send = (runner: Runner, path: string, more: Partial<Wanted> = {}) =>
      runner.send({
        ...{ method: 'POST', address: `${site.origin}/sending${path}`, fields: {}, headers: {} },
        ...more,
      });
    const all: Wanted['fields'] = {
      ...{ asked: ['asked'], origin: ['origin'], type: ['type'], text: ['text'] },
      ...{ app: ['app'], site: ['site'] },
    };
    const arrived = (path: string) => site.seen.filter((one) => one.includes(path));

    it('sends what it is given, the way that a page of the site does', async ({ runner }) => {
      const body: Wanted['body'] = {
        all: { id: { number: '12345678901234567890' }, text: 'ä "b"', to: [1, null, true] },
      };
      const headers = { 'X-App': 'web' };
      expect(await send(runner, '/echo', { body, headers, fields: all })).toEqual({
        ...{ url: `${site.origin}/sending/echo`, status: 200, rows: [], missing: {} },
        values: {
          ...{ asked: 'POST /sending/echo', origin: site.origin, site: 'same-origin', app: 'web' },
          ...{
            type: 'application/json',
            text: '{"id":12345678901234567890,"text":"ä \\"b\\"","to":[1,null,true]}',
          },
        },
      });
      const form: Partial<Wanted> = {
        method: 'PUT',
        body: { written: 'form', of: { all: { a: 'b & c', to: ['1', '2'] } } },
      };
      expect(await send(runner, '/echo', { ...form, fields: all })).toMatchObject({
        values: {
          ...{ asked: 'PUT /sending/echo', text: 'a=b+%26+c&to=1&to=2' },
          type: 'application/x-www-form-urlencoded;charset=UTF-8',
        },
      });
      const parts: Partial<Wanted> = { body: { written: 'parts', of: { all: { a: 'b & "c"' } } } };
      expect(await send(runner, '/echo', { ...parts, fields: all })).toMatchObject({
        values: {
          type: 'multipart/form-data; boundary=----matcha',
          // Reading makes one space of all that is between two words.
          text: '------matcha Content-Disposition: form-data; name="a" b & "c" ------matcha--',
        },
      });
      const nothing = await send(runner, '/echo', { method: 'DELETE', fields: { text: ['text'] } });
      expect(nothing.values).toEqual({ text: '' });
      expect(await runner.tabs()).toEqual([]);
    });

    it('repeats a cookie, and sends nothing when there is none', async ({ runner }) => {
      const add = () =>
        send(runner, '/add?cookie', {
          body: { all: { text: 'Milk', token: { cookie: 'csrf' } } },
          ...{ headers: { 'x-csrf': { cookie: 'csrf' } }, fields: { id: ['note', 'id'] } },
        });
      await expect(add()).rejects.toMatchObject({
        ...{ code: 'NOT_FOUND', message: expect.stringContaining('has no cookie csrf here yet') },
      });
      expect(arrived('/add?cookie')).toEqual([]);
      await runner.open(`${site.origin}/sending/notes`);
      expect(await add()).toMatchObject({ status: 201, values: { id: 'n1' } });
      expect(await send(runner, '/add', { body: { all: {} } })).toMatchObject({
        ...{ status: 403, instead: '{"error":"Where are you from?"}' },
      });
    });

    it('says what is there now, and hides a key in that', async ({ runner }) => {
      const body = { all: { open: false, token: 'another', color: 'green' } };
      const { made } = await send(runner, '/changed', { body });
      expect(made).toEqual({
        ...{ answer: 'id 7', name: 'Tea', open: 'false' },
        token: expect.stringMatching(/^\[hidden h\d+: /),
      });
    });

    it('never shows half a secret', async () => {
      const runner = await host.start({
        environment: { tenant: 'local', id: `sending-${++count}`, settings: {} },
        secrets: async () => [],
        toHide: async () => [{ name: 'deploy', value: LONG_SECRET }],
        keep: async () => {},
        manifests: async () => [],
      });
      try {
        const { made } = await send(runner, '/changed', { body: { all: { note: 'x' } } });
        expect(made?.note).toMatch(/^Rotate the password .*\[secret/);
        expect(made?.note).not.toContain('correct');
        const { whole } = await send(runner, '/changed', { isWhole: true });
        expect(whole).toMatchObject({
          ...{ id: 7, name: 'Tea', open: false },
          note: expect.stringMatching(/It is \[secret: deploy\] now$/),
          token: expect.stringMatching(/^\[hidden h\d+: /),
        });
        expect(await send(runner, '/form', { isWhole: true })).not.toHaveProperty('whole');
        // Nobody can find it out by guessing either.
        const asks = async (...words: string[]) => {
          const how = {
            method: 'POST',
            address: `${site.origin}/sending/key`,
            fields: {},
            headers: {},
          };
          const { landed } = await runner.send(how as Wanted, { words, sent: ['no such words'] });
          return landed;
        };
        expect(await asks('your pass')).toMatchObject({ isSeen: true });
        expect(await asks(LONG_SECRET.slice(0, 9))).toMatchObject({
          isSeen: false,
          isThere: false,
        });
      } finally {
        await runner.stop();
      }
    });

    it('knows which text went with which request', async ({ runner }) => {
      const { tab, lines } = await runner.open(`${site.origin}/sending/cart`);
      const [, ref = ''] = /"Fill it"[^\n]*?\[(e\d+)\]/.exec(lines.join('\n')) ?? [];
      await runner.act(tab, { do: 'click', ref });
      await vi.waitUntil(async () => (await runner.tabs())[0]?.title === 'All of it');
      const carts = (await runner.requests(tab)).filter(({ url }) => url.endsWith('?cart'));
      const sent = async (text: string) =>
        (await runner.requests(tab, text)).filter((one) => one.sent);
      expect(await sent('Green tea')).toMatchObject([
        { request: carts[1]?.request, sent: [{ path: 'add' }] },
      ]);
      expect(await sent('Blue cup')).toMatchObject([
        { request: carts[2]?.request, sent: [{ path: 'remove' }] },
      ]);
    });

    it('says how it went, in each way that a site can say it', async ({ runner }) => {
      const plain = async (path: string) => {
        const { url: _, values, rows, missing, ...rest } = await send(runner, path);
        expect([values, rows, missing]).toEqual([{}, [], {}]);
        return rest;
      };
      expect(await plain('/made')).toEqual({
        status: 201,
        made: { answer: 'note id 7, /sending/notes/7' },
      });
      expect(await plain('/empty')).toEqual({ status: 204 });
      const { landed, ...ok } = await plain('/ok');
      expect(ok).toEqual({ status: 200, says: 'OK, thanks' });
      expect(landed?.words).toEqual(['ok', 'thanks']);
      expect(await plain('/broken')).toEqual({ status: 500, instead: '{"error":"Oh no"}' });
      expect(await plain('/robots')).toEqual({ status: 200, instead: 'Just a moment...' });
      expect(await plain('/no')).toEqual({
        status: 200,
        refused: expect.stringMatching(/^{"ok":false,"why":"Not today","token":"\[hidden h\d+: /),
      });
    });

    it('goes to look where a site shows what came of it', async ({ runner }) => {
      const url = `${site.origin}/sending/done`;
      expect(await send(runner, '/form')).toMatchObject({
        url,
        status: 200,
        instead: 'Your notes',
      });
      // What it looks for can be in that page.
      const fields = { notes: ['data', 'notes'] };
      expect(await send(runner, '/form', { fields })).toMatchObject({
        url,
        values: { notes: '2' },
      });
      const see = `/on?with=302&to=${encodeURIComponent('/sending/echo?seen')}`;
      expect((await send(runner, see, { fields: all })).values.asked).toBe('GET /sending/echo');
      expect(arrived('/sending/echo?seen')).toEqual(['GET /sending/echo?seen']);
      // That page says no, and not the one that took it.
      expect(await send(runner, '/on?with=303&to=/sending/broken')).toMatchObject({
        ...{
          status: 303,
          unsure: expect.stringMatching(/on another page, and that one answered 500\.$/),
        },
      });
    });

    it('sends it again only where the site says that it goes instead', async ({ runner }) => {
      const { port } = new URL(site.origin);
      const body = { all: { a: 'b' } };
      const fields = { asked: ['asked'], text: ['text'] };
      const on = `/on?with=307&to=${encodeURIComponent('/sending/echo?instead')}`;
      expect((await send(runner, on, { body, fields })).values).toEqual({
        ...{ asked: 'POST /sending/echo', text: '{"a":"b"}' },
      });
      expect(arrived('/sending/echo?instead')).toEqual(['POST /sending/echo?instead']);
      const address = `http://milk.localhost:${port}/sending/www`;
      const { url, values } = await send(runner, '', { address, body, fields });
      expect(url).toBe(`http://www.milk.localhost:${port}/sending/www`);
      expect(values).toEqual({ asked: 'POST www', text: '{"a":"b"}' });
    });

    it('never goes to another site', async ({ runner }) => {
      for (const code of [302, 307]) {
        const to = encodeURIComponent(`${other.origin}/sending/echo`);
        const { unsure } = await send(runner, `/on?with=${code}&to=${to}`, { body: { all: {} } });
        expect(unsure).toBe(
          `${site.host} sends this on to ${other.host}, and Matcha does not go there.`,
        );
      }
      expect(other.seen).toEqual([]);
    });

    it('says when nobody can tell if it got there, and does not try again', async ({ runner }) => {
      expect(await send(runner, '/lost')).toMatchObject({
        ...{ status: 0, unsure: `${site.host} did not answer.` },
      });
      // On a connection that is open already, any browser tries again before it says that it was lost.
      expect(arrived('/sending/lost').length).toBeLessThanOrEqual(3);
      expect((await send(runner, '/half')).unsure).toBe(
        `${site.host} answered 201, and then the connection broke off.`,
      );
      expect(arrived('/sending/half')).toHaveLength(1);
      const gone = await startTestSite();
      await gone.close();
      const address = `${gone.origin}/sending/echo`;
      await expect(send(runner, '', { address })).rejects.toMatchObject({
        ...{ code: 'SITE_CHANGED', message: expect.stringContaining('so nothing was sent') },
      });
    });

    it('says how a page has sent something, for a shortcut', async ({ runner }) => {
      const { tab, lines } = await runner.open(`${site.origin}/sending/notes`);
      const ref = (label: string) =>
        new RegExp(`"${label}"[^\\n]*?\\[(e\\d+)\\]`).exec(lines.join('\n'))?.[1] ?? '';
      const type = (to: string, text: string) =>
        runner.act(tab, { do: 'type', ref: ref(to), text, enter: false });
      const sent = async (button: string, text: string) => {
        await type('Note', text);
        await runner.act(tab, { do: 'click', ref: ref(button) });
        await runner.wait(tab, `to ${text}`, 5000);
        return (await runner.requests(tab, text)).filter((one) => one.sent);
      };
      expect(await sent('Add', 'Buy oat milk')).toMatchObject([
        {
          ...{ method: 'POST', status: 201 },
          sent: [{ path: 'text', value: 'Buy oat milk' }],
          gave: ['note.id', 'note.text', 'key'],
          step: "send('POST /sending/add', { list: number('12345678901234567890'), text: 'Buy oat milk', loud: false }, { read: { text: 'note.text' }, headers: { 'x-csrf': cookie('csrf'), 'x-app': 'web' } })",
        },
      ]);
      const [asked] = await sent('Ask', 'Call mum');
      expect(asked?.step).toContain('{\\n  add(text: $text){ id }\\n}');
      expect(asked?.step).toContain("variables: { text: 'Call mum' }");

      // This one sends no words, so only its address says what it is.
      await runner.act(tab, { do: 'click', ref: ref('Like') });
      await runner.wait(tab, 'Liked 204', 5000);
      const [liked, ...more] = (await runner.requests(tab, 'LIKE=')).filter((one) => one.step);
      const step =
        "send('PUT /sending/empty?like=7', null, { headers: { 'x-csrf': cookie('csrf') } })";
      expect([liked, more]).toMatchObject([{ method: 'PUT', status: 204, step }, []]);
      const { request = '' } = liked ?? {};
      expect(await runner.requestOf(tab, request)).toMatchObject({
        request,
        status: 204,
        step,
        body: '',
      });

      const [keyed] = await sent('Add with a key', 'Water plants');
      expect(keyed).not.toHaveProperty('step');
      expect(keyed?.why_not).toMatch(
        /no page here sends that when it opens \(authorization: .*\[hidden h\d+: \d+ letters\]\)\. So take the steps/,
      );
      // Written in parts, like all that can have a file in it.
      expect(await sent('Add as a file', 'Feed cat')).toMatchObject([
        {
          sent: [{ path: 'text', value: 'Feed cat' }],
          step: "send('POST /sending/echo', parts({ text: 'Feed cat' }), { read: { text: 'text' } })",
        },
      ]);

      const renewed = await runner.open(`${site.origin}/sending/renewed`);
      await runner.wait(renewed.tab, 'Ready', 5000);
      const stepOf = async (button: string, text: string) => {
        const said = new RegExp(`"${button}"[^\\n]*?\\[(e\\d+)\\]`).exec(renewed.lines.join('\n'));
        await runner.act(renewed.tab, { do: 'click', ref: said?.[1] ?? '' });
        await runner.wait(renewed.tab, `Said ${text}`, 5000);
        return (await runner.requests(renewed.tab, text)).find((one) => one.sent)?.step;
      };
      expect(await stepOf('Add with a new key', 'Mow lawn')).toBe(
        "send('POST /sending/echo', { text: 'Mow lawn' }, { read: { text: 'text' }, headers: { authorization: page('/sending/renewed') } })",
      );
      // Not just any JSON, and the site wants to hear that.
      expect(await stepOf('Change it', 'Cut hedge')).toBe(
        "send('PATCH /sending/echo', [{ op: 'add', path: '/text', value: 'Cut hedge' }], { read: { text: 'text' }, headers: { 'content-type': 'application/json-patch+json' } })",
      );

      await type('Form note', 'Pay rent & more');
      await runner.act(tab, { do: 'click', ref: ref('Send the form') });
      const all = await runner.requests(tab, 'pay rent & more');
      expect(all.filter((one) => one.sent)).toMatchObject([
        {
          ...{ method: 'POST', status: 303, sent: [{ path: 'text', value: 'Pay rent & more' }] },
          step: "send('POST /sending/form', form({ text: 'Pay rent & more', token: cookie('csrf'), to: ['a', 'b'] }))",
        },
      ]);
      // Its page is gone. Nobody should go there to do it again, only to see what it sent.
      await expect(runner.requestOf(tab, keyed?.request ?? '')).rejects.toMatchObject({
        ...{ code: 'NOT_FOUND', next: `network ${tab} --find /sending/echo` },
      });
    });
  });
}
