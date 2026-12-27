import type {
  EnvironmentStore,
  ItemDraft,
  OpenDesk,
  Secret,
  Vault,
  VaultDesk,
  VaultStore,
} from '@matcha/core';
import type { VaultHead } from '@matcha/protocol';
import { describe, expect, it } from 'vitest';

/** Every EnvironmentStore must pass these. `make` gives a new, empty store. */
export function environmentContract(name: string, make: () => Promise<EnvironmentStore>): void {
  describe(`${name} keeps the environment promises`, () => {
    const work = { tenant: 'local', id: 'work', settings: { locale: 'en-GB' } };

    it('remembers environments, and refuses duplicates', async () => {
      const store = await make();
      await store.create(work);
      expect(await store.list('local')).toEqual([work]);
      await expect(store.create(work)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    });

    it('lets only one holder in at a time', async () => {
      const store = await make();
      await store.create(work);
      const lease = await store.lease('local', 'work');
      expect(lease.environment).toEqual(work);
      await expect(store.lease('local', 'work')).rejects.toMatchObject({ code: 'ENV_BUSY' });
      await lease.release();
      await (await store.lease('local', 'work')).release();
    });

    it('deletes one for good, but not while it is in use', async () => {
      const store = await make();
      await store.create({ ...work, temporary: true, only_me: true });
      expect(await store.list('local')).toEqual([{ ...work, temporary: true, only_me: true }]);
      const lease = await store.lease('local', 'work');
      await expect(store.delete('local', 'work')).rejects.toMatchObject({ code: 'ENV_BUSY' });
      await lease.release();
      await expect(store.delete('someone-else', 'work')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await store.delete('local', 'work');
      expect(await store.list('local')).toEqual([]);
      await store.create(work);
      await (await store.lease('local', 'work')).release();
    });

    it('keeps tenants apart', async () => {
      const store = await make();
      await store.create(work);
      expect(await store.list('someone-else')).toEqual([]);
      for (const [tenant, id] of [
        ['someone-else', 'work'],
        ['local', 'missing'],
        ['local', '../work'],
      ] as const) {
        await expect(store.lease(tenant, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      }
    });
  });
}

/** Every vault must pass these, on both of its sides. `make` gives a new, empty one. */
export function vaultContract(name: string, make: () => Promise<Vault & VaultDesk>): void {
  const work = { id: 'work' };
  const home = { id: 'home' };
  const bank = { id: 'bank', only_me: true };
  const password = 'tall green kettle';
  const github: Secret = {
    name: 'github',
    kind: 'login',
    sites: ['github.com'],
    username: 'sam',
    value: 'a long secret value',
  };
  const code = { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA-1' } as const;
  const passkey = { id: 'aWQ=', site: 'github.com', key: 'a2V5', user: 'dXNlcg==', count: 1 };
  /** The vault in front of its person, who has just picked a password. */
  const opened = async (vault: VaultDesk, tenant = 'local') => {
    if (!(await vault.known(tenant))) await vault.choose(tenant, password);
    const desk = await vault.open(tenant, { password });
    if (!desk) throw new Error('The password does not work.');
    return desk;
  };
  const idOf = async (desk: OpenDesk, name: string) =>
    (await desk.items()).find((item) => item.name === name)?.id ?? '';
  const draft: ItemDraft = {
    ...{ name: 'my-bank', kind: 'login', sites: ['bank.test'], username: 'sam' },
    ...{ value: 'only for me to know', only_me: true, environments: [] },
  };

  describe(`${name} keeps its promises to agents`, () => {
    it('shows what there is, without values', async () => {
      const vault = await make();
      const full = { ...github, code, passkeys: [passkey], page: 'https://github.com/login' };
      await vault.put('local', work, full);
      const info = { name: 'github', kind: 'login', sites: ['github.com'], username: 'sam' };
      const has = ['password', 'code', 'passkey'];
      const list = await vault.list('local');
      expect(list).toEqual([{ ...info, has, environments: ['work'], only_me: false }]);
      expect(await vault.granted('local', { id: 'work' })).toEqual([full]);
      expect(await vault.list('someone-else')).toEqual([]);
    });

    it('gives a secret only to the environments it is shared with', async () => {
      const vault = await make();
      await vault.put('local', work, github);
      await vault.put('someone-else', work, { ...github, value: 'their own value' });
      expect(await vault.granted('local', { id: 'work' })).toEqual([github]);
      expect(await vault.granted('local', { id: 'home' })).toEqual([]);
      // Nobody may see it anywhere, so hiding needs all of them.
      expect(await vault.everything('local')).toEqual([github]);

      await vault.share('local', 'github', 'home');
      expect(await vault.granted('local', { id: 'home' })).toEqual([github]);
      await expect(vault.share('local', 'gitlab', 'home')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      // One secret, so what is added is there everywhere.
      const { value: _, ...more } = github;
      await vault.put('local', home, { ...more, code });
      expect(await vault.granted('local', { id: 'work' })).toEqual([{ ...github, code }]);
    });

    it('keeps a secret when its last environment is gone', async () => {
      const vault = await make();
      await vault.put('local', work, github);
      await vault.leave('local', 'work');
      expect(await vault.granted('local', { id: 'work' })).toEqual([]);
      expect(await vault.list('local')).toMatchObject([{ name: 'github', environments: [] }]);
      await vault.share('local', 'github', 'home');
      expect(await vault.granted('local', { id: 'home' })).toEqual([github]);
    });

    it('lets an environment add to a login, but never change what is there', async () => {
      const vault = await make();
      await vault.put('local', work, github);
      const { value: _, username: __, ...more } = github;
      const page = 'https://github.com/login';
      await vault.put('local', work, { ...more, code });
      await vault.put('local', work, { ...more, passkeys: [passkey], page });
      const used = { ...passkey, key: 'b3RoZXI=', count: 5 };
      await vault.put('local', work, { ...more, passkeys: [used] });
      const full = { ...github, code, page, passkeys: [{ ...passkey, count: 5 }] };
      expect(await vault.granted('local', { id: 'work' })).toEqual([full]);

      for (const change of [
        { value: 'a different value' },
        { code },
        { username: 'someone' },
        { sites: ['evil.test'] },
        { kind: 'api_key' as const },
      ]) {
        const wrong = vault.put('local', work, { ...more, ...change });
        await expect(wrong, Object.keys(change)[0]).rejects.toMatchObject({ code: 'NEEDS_PERSON' });
      }
      expect(await vault.granted('local', { id: 'work' })).toEqual([full]);

      // A person can, and what they did not mention stays.
      await (await opened(vault)).put(work, { ...more, value: 'from a person' });
      expect(await vault.granted('local', { id: 'work' })).toEqual([
        { ...full, value: 'from a person' },
      ]);
    });

    it('never takes an old password along to another site', async () => {
      const vault = await make();
      const page = 'https://github.com/login';
      await vault.put('local', work, { ...github, page, passkeys: [passkey] });
      const desk = await opened(vault);
      // Someone was talked into giving only the setup key, for a site that is not theirs.
      const elsewhere = { name: github.name, kind: github.kind, sites: ['evil.test'], code };
      await desk.put(work, elsewhere);
      expect(await vault.granted('local', { id: 'work' })).toEqual([elsewhere]);
      const [item] = await desk.items();
      // But its person still finds it.
      expect((await desk.item(item?.id ?? ''))?.past[0]?.value).toBe(github.value);
    });

    it('never turns a password into a key, which works in more places', async () => {
      const vault = await make();
      await vault.put('local', work, github);
      const desk = await opened(vault);
      const { name, sites } = github;
      const key = { name, sites, kind: 'api_key', code } as const;
      await desk.put(work, key);
      expect(await vault.granted('local', work)).toEqual([key]);
    });

    it('does not let one environment touch what only another may use', async () => {
      const vault = await make();
      await vault.put('local', work, github);
      const wider = { ...github, sites: ['evil.test'], value: 'a different value' };
      for (const side of [
        () => vault.put('local', home, wider),
        async () => (await opened(vault)).put(home, wider),
      ]) {
        await expect(side()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      }
      expect(await vault.granted('local', { id: 'work' })).toEqual([github]);
    });

    it('refuses what it could not hide, or what is not one site', async () => {
      const vault = await make();
      for (const wrong of [
        { value: 'short' },
        { sites: ['co.uk'] },
        { sites: [] },
        { name: 'Not A Name' },
      ]) {
        const put = vault.put('local', work, { ...github, ...wrong });
        await expect(put).rejects.toMatchObject({ code: 'BAD_INPUT' });
      }
      expect(await vault.list('local')).toEqual([]);
    });

    it('loses nothing when many are saved at once', async () => {
      const vault = await make();
      const names = ['a', 'b', 'c', 'd', 'e'];
      await Promise.all(names.map((name) => vault.put('local', work, { ...github, name })));
      const saved = await vault.list('local');
      expect(saved.map((secret) => secret.name).sort()).toEqual(names);
    });
  });

  describe(`${name} keeps its promises to a person`, () => {
    it('opens with their password or their recovery code, and nothing else', async () => {
      const vault = await make();
      expect(await vault.known('local')).toBe(false);
      expect(await vault.open('local', { password })).toBeUndefined();
      await expect(vault.choose('local', 'too short')).rejects.toMatchObject({ code: 'BAD_INPUT' });
      const { recovery } = await vault.choose('local', password);
      expect(await vault.known('local')).toBe(true);
      expect(await vault.known('someone-else')).toBe(false);
      await expect(vault.choose('local', 'an agent picks one')).rejects.toMatchObject({
        code: 'NOT_ALLOWED',
      });
      expect(await vault.open('local', { password })).toBeDefined();
      expect(await vault.open('local', { recovery: recovery.toLowerCase() })).toBeDefined();
      expect(await vault.open('local', { password: `${password}s` })).toBeUndefined();
      expect(await vault.open('local', { recovery: password })).toBeUndefined();
      expect(await vault.open('local', { password: recovery })).toBeUndefined();
    });

    it('takes a new password, and the recovery code goes on working', async () => {
      const vault = await make();
      const { recovery } = await vault.choose('local', password);
      await vault.put('local', work, github);
      const next = 'a better password';
      expect(await vault.setPassword('local', { password: 'not that one' }, next)).toBe(false);
      expect(await vault.setPassword('local', { recovery }, next)).toBe(true);
      expect(await vault.open('local', { password })).toBeUndefined();
      expect(await vault.open('local', { recovery })).toBeDefined();
      expect(await vault.setPassword('local', { password: next }, password)).toBe(true);
      const desk = await opened(vault);
      expect(await desk.items()).toMatchObject([{ name: 'github' }]);
    });

    it('makes everything new when a recovery code got lost', async () => {
      const vault = await make();
      const { recovery } = await vault.choose('local', password);
      await vault.put('local', work, github);
      const before = await opened(vault);
      await before.save([draft]);
      await before.unlock('bank', []);
      expect(await vault.renew('local', 'not that one')).toBeUndefined();
      const fresh = await vault.renew('local', password);
      expect(fresh?.recovery).not.toBe(recovery);
      expect(await vault.open('local', { recovery })).toBeUndefined();
      expect(await vault.open('local', { recovery: fresh?.recovery ?? '' })).toBeDefined();
      // Whoever was looking has to come in again. Agents go on, but not with only-me secrets.
      await expect(before.items()).rejects.toMatchObject({ code: 'LOCKED' });
      expect(await vault.onlyMe('local')).toBe('locked');
      expect(await vault.granted('local', { id: 'work' })).toEqual([github]);
      expect(await (await opened(vault)).items()).toHaveLength(2);
    });

    it('keeps only-me secrets from agents until they are let in, and only there', async () => {
      const vault = await make();
      expect(await vault.onlyMe('local')).toBe('none');
      const desk = await opened(vault);
      expect(await vault.onlyMe('local')).toBe('none');
      await desk.save([draft, { ...draft, name: 'my-mail' }]);
      const id = await idOf(desk, 'my-bank');
      expect(await vault.onlyMe('local')).toBe('locked');
      const nothing = async () => {
        expect(await vault.list('local')).toEqual([]);
        expect(await vault.everything('local')).toEqual([]);
        expect(await vault.granted('local', bank)).toEqual([]);
      };
      await nothing();
      await expect(vault.put('local', bank, github)).rejects.toMatchObject({ code: 'LOCKED' });

      await desk.unlock('bank', [id]);
      expect(await vault.onlyMe('local')).toBe('open');
      expect(await vault.onlyMe('someone-else')).toBe('none');
      const mine = { name: 'my-bank', value: draft.value };
      expect(await vault.granted('local', bank)).toMatchObject([mine]);
      // Also not for an ordinary environment that has the same name by now.
      for (const id of ['work', 'bank']) expect(await vault.granted('local', { id })).toEqual([]);
      const taking = vault.put('local', { id: 'bank' }, { ...github, name: 'my-bank' });
      await expect(taking).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
      expect(await vault.everything('local')).toHaveLength(2);
      const all = await vault.list('local');
      expect(all).toMatchObject([
        { name: 'my-bank', only_me: true, environments: ['bank'] },
        { name: 'my-mail', only_me: true, environments: [] },
      ]);
      // Agents can't pass it on.
      await expect(vault.share('local', 'my-bank', 'work')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      // What is made there is only-me too.
      await vault.put('local', bank, github);
      expect((await vault.list('local')).at(-1)).toMatchObject({ name: 'github', only_me: true });

      await vault.lock('local');
      await nothing();
      // The next time, they pick again.
      await desk.unlock('bank', []);
      expect(await vault.granted('local', bank)).toEqual([]);
    });

    it('is a password manager: add, look, change, move, delete', async () => {
      const vault = await make();
      await vault.put('local', work, { ...github, passkeys: [passkey] });
      const desk = await opened(vault);
      const id = await idOf(desk, 'github');
      expect(await desk.item(id)).toMatchObject({ value: github.value, only_me: false, past: [] });
      const { name: _, ...same } = { ...github, only_me: false, environments: ['work'] };
      const changed = {
        ...same,
        id,
        name: 'git',
        value: 'a newer value',
        note: 'Old laptop',
        code,
      };
      await desk.save([changed]);
      const { value } = github;
      const now = { name: 'git', value: 'a newer value', passkeys: [passkey], past: [{ value }] };
      expect(await desk.item(id)).toMatchObject({ ...now, code, note: 'Old laptop' });
      // Old ones may still show somewhere.
      expect((await vault.everything('local')).map((one) => one.value)).toContain(value);
      expect(JSON.stringify(await vault.granted('local', { id: 'work' }))).not.toContain(
        'Old laptop',
      );

      await desk.save([{ ...changed, only_me: true, environments: [], code: 'none' }]);
      expect(await vault.list('local')).toEqual([]);
      const moved = await desk.item(id);
      expect(moved).toMatchObject({ ...now, only_me: true });
      expect(moved?.code).toBeUndefined();
      await desk.remove(id);
      expect(await desk.item(id)).toBeUndefined();
      expect(await desk.items()).toEqual([]);
      await expect(desk.save([changed])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('sorts with tags, and one secret can have many', async () => {
      const vault = await make();
      const aws = { ...github, name: 'aws', tags: ['shop', 'acme', 'shop'] };
      await vault.put('local', work, aws);
      await vault.put('local', work, github);
      await vault.put('local', home, { ...github, name: 'elsewhere' });
      const desk = await opened(vault);
      await desk.save([{ ...draft, tags: ['acme'] }]);
      const tags = async () =>
        Object.fromEntries((await desk.items()).map((item) => [item.name, item.tags]));
      const before = { aws: ['acme', 'shop'], github: undefined, elsewhere: undefined };
      expect(await tags()).toEqual({ ...before, 'my-bank': ['acme'] });
      expect((await vault.granted('local', work))[0]?.tags).toEqual(['acme', 'shop']);

      // Only what this environment may use.
      const all = ['aws', 'github', 'elsewhere', 'my-bank'];
      await vault.tag('local', work, all, 'tea', true);
      const more = { aws: ['acme', 'shop', 'tea'], github: ['tea'], elsewhere: undefined };
      expect(await tags()).toEqual({ ...more, 'my-bank': ['acme'] });
      await vault.tag('local', work, all, 'tea', false);
      expect(await tags()).toEqual({ ...before, 'my-bank': ['acme'] });

      // An agent that adds to a login takes none away. A person says how it is.
      await vault.put('local', work, { ...github, value: undefined, code, tags: ['tea'] });
      await vault.put('local', work, { ...aws, value: undefined, code, tags: ['tea'] });
      expect(await tags()).toMatchObject({ aws: ['acme', 'shop', 'tea'], github: ['tea'] });
      const { name: _, ...same } = { ...github, only_me: false, environments: ['work'] };
      await desk.save([{ ...same, id: await idOf(desk, 'aws'), name: 'aws', tags: ['shop'] }]);
      await desk.save([{ ...same, id: await idOf(desk, 'github'), name: 'github', tags: [] }]);
      expect(await tags()).toMatchObject({ aws: ['shop'], github: undefined });
      await expect(desk.save([{ ...draft, name: 'b', tags: ['Not One'] }])).rejects.toMatchObject({
        code: 'BAD_INPUT',
      });
    });

    it('takes all of many, or none', async () => {
      const vault = await make();
      const desk = await opened(vault);
      const names = Array.from({ length: 300 }, (_, at) => `login-${at}`);
      await expect(
        desk.save([...names, 'login-7'].map((name) => ({ ...draft, name }))),
      ).rejects.toThrow(/another one called login-7/);
      await expect(
        desk.save([draft, { ...draft, name: 'other', value: 'tiny' }]),
      ).rejects.toMatchObject({ code: 'BAD_INPUT' });
      expect(await desk.items()).toEqual([]);
      await desk.save(names.map((name) => ({ ...draft, name })));
      expect(await desk.items()).toHaveLength(300);
      await expect(desk.save([{ ...draft, name: 'login-1', only_me: false }])).rejects.toThrow(
        /another one/,
      );
    });
  });
}

/** Every VaultStore must pass these. `make` gives a new, empty store. */
export function vaultStoreContract(name: string, make: () => Promise<VaultStore>): void {
  describe(`${name} keeps the vault store promises`, () => {
    const head: VaultHead = {
      ...{ format: 1, key: 'one' },
      locks: [{ holder: 'machine', sealed: 'b25l' }],
    };
    const other: VaultHead = {
      ...{ format: 1, key: 'two' },
      locks: [{ holder: 'paper', sealed: 'dHdv' }],
    };
    const a = { id: 'a', sealed: 'YWFh' };
    const b = { id: 'b', sealed: 'YmJi' };

    it('makes a vault with the first write, which needs a head', async () => {
      const store = await make();
      expect(await store.read('mine')).toBeUndefined();
      expect(await store.write('mine', { after: 3, head })).toBe(false);
      await expect(store.write('mine', { after: 0, boxes: [a] })).rejects.toThrow();
      expect(await store.read('mine')).toBeUndefined();
      expect(await store.write('mine', { after: 0, head, boxes: [a] })).toBe(true);
      const boxes = [{ ...a, revision: 1 }];
      expect(await store.read('mine')).toEqual({ revision: 1, head, boxes });
    });

    it('gives only what is newer, also what was deleted', async () => {
      const store = await make();
      await store.write('mine', { after: 0, head, boxes: [a, b] });
      expect(await store.write('mine', { after: 1, boxes: [{ id: 'a' }] })).toBe(true);
      expect(await store.write('mine', { after: 2, head: other })).toBe(true);
      const now = { revision: 3, head: other };
      const gone = { id: 'a', revision: 2 };
      expect(await store.read('mine', 1)).toEqual({ ...now, boxes: [gone] });
      expect(await store.read('mine', 3)).toEqual({ ...now, boxes: [] });
      const all = await store.read('mine');
      expect(all?.boxes.toSorted((x, y) => x.id.localeCompare(y.id))).toEqual([
        gone,
        { ...b, revision: 1 },
      ]);
    });

    it('writes nothing at all when someone else was first', async () => {
      const store = await make();
      await store.write('mine', { after: 0, head, boxes: [a] });
      await store.write('mine', { after: 1, boxes: [b] });
      const before = await store.read('mine');
      for (const after of [0, 1, 3]) {
        const late = { after, head: other, boxes: [{ id: 'a' }, { id: 'c', sealed: 'Y2Nj' }] };
        expect(await store.write('mine', late)).toBe(false);
      }
      expect(await store.read('mine')).toEqual(before);
    });

    it('lets exactly one of many win', async () => {
      const store = await make();
      await store.write('mine', { after: 0, head });
      const ids = ['a', 'b', 'c', 'd', 'e'];
      const won = await Promise.all(
        ids.map((id) => store.write('mine', { after: 1, boxes: [{ id, sealed: 'YWFh' }] })),
      );
      expect(won.filter(Boolean)).toHaveLength(1);
      const now = await store.read('mine');
      expect(now).toMatchObject({ revision: 2, boxes: [{ id: ids[won.indexOf(true)] }] });
    });

    it('keeps vaults apart, and forgets one for good', async () => {
      const store = await make();
      await store.write('mine', { after: 0, head, boxes: [a] });
      await store.write('yours', { after: 0, head: other, boxes: [{ ...a, sealed: 'eW91' }] });
      await store.delete('mine');
      expect(await store.read('mine')).toBeUndefined();
      const boxes = [{ id: 'a', sealed: 'eW91', revision: 1 }];
      expect(await store.read('yours')).toEqual({ revision: 1, head: other, boxes });
      await store.write('mine', { after: 0, head });
      expect(await store.read('mine')).toEqual({ revision: 1, head, boxes: [] });
    });
  });
}
