import type { EnvironmentStore, Secret, Vault, VaultStore } from '@matcha/core';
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
      await store.create({ ...work, temporary: true });
      expect(await store.list('local')).toEqual([{ ...work, temporary: true }]);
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

/** Every Vault must pass these. `make` gives a new, empty vault. */
export function vaultContract(name: string, make: () => Promise<Vault>): void {
  describe(`${name} keeps the vault promises`, () => {
    const github: Secret = {
      name: 'github',
      kind: 'login',
      sites: ['github.com'],
      username: 'sam',
      value: 'a long secret value',
    };

    const code = { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA-1' } as const;
    const passkey = { id: 'aWQ=', site: 'github.com', key: 'a2V5', user: 'dXNlcg==', count: 1 };

    it('shows what there is, without values', async () => {
      const vault = await make();
      const full = { ...github, code, passkeys: [passkey], page: 'https://github.com/login' };
      await vault.put('local', 'work', full);
      const info = { name: 'github', kind: 'login', sites: ['github.com'], username: 'sam' };
      const has = ['password', 'code', 'passkey'];
      const list = await vault.list('local');
      expect(list).toEqual([{ ...info, has, environments: ['work'] }]);
      expect(await vault.granted('local', 'work')).toEqual([full]);
      expect(await vault.list('someone-else')).toEqual([]);
    });

    it('gives a secret only to the environments it is shared with', async () => {
      const vault = await make();
      await vault.put('local', 'work', github);
      await vault.put('someone-else', 'work', { ...github, value: 'their own value' });
      expect(await vault.granted('local', 'work')).toEqual([github]);
      expect(await vault.granted('local', 'home')).toEqual([]);
      // Nobody may see it anywhere, so hiding needs all of them.
      expect(await vault.everything('local')).toEqual([github]);

      await vault.share('local', 'github', 'home');
      expect(await vault.granted('local', 'home')).toEqual([github]);
      await expect(vault.share('local', 'gitlab', 'home')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      // One secret, so a new value is new everywhere.
      const newer = { ...github, value: 'a newer value' };
      await vault.put('local', 'home', newer, true);
      expect(await vault.granted('local', 'work')).toEqual([newer]);
    });

    it('keeps a secret when its last environment is gone, until a person removes it', async () => {
      const vault = await make();
      await vault.put('local', 'work', github);
      await vault.leave('local', 'work');
      expect(await vault.granted('local', 'work')).toEqual([]);
      expect(await vault.list('local')).toMatchObject([{ name: 'github', environments: [] }]);
      await vault.share('local', 'github', 'home');
      expect(await vault.granted('local', 'home')).toEqual([github]);
      await vault.remove('local', 'github');
      expect(await vault.list('local')).toEqual([]);
    });

    it('lets an environment add to a login, but never change what is there', async () => {
      const vault = await make();
      await vault.put('local', 'work', github);
      const { value: _, username: __, ...more } = github;
      const page = 'https://github.com/login';
      await vault.put('local', 'work', { ...more, code });
      await vault.put('local', 'work', { ...more, passkeys: [passkey], page });
      const used = { ...passkey, key: 'b3RoZXI=', count: 5 };
      await vault.put('local', 'work', { ...more, passkeys: [used] });
      const full = { ...github, code, page, passkeys: [{ ...passkey, count: 5 }] };
      expect(await vault.granted('local', 'work')).toEqual([full]);

      for (const change of [
        { value: 'a different value' },
        { code },
        { username: 'someone' },
        { sites: ['evil.test'] },
        { kind: 'api_key' as const },
      ]) {
        const wrong = vault.put('local', 'work', { ...more, ...change });
        await expect(wrong, Object.keys(change)[0]).rejects.toMatchObject({ code: 'NEEDS_PERSON' });
      }
      expect(await vault.granted('local', 'work')).toEqual([full]);

      // A person can, and what they did not mention stays.
      await vault.put('local', 'work', { ...more, value: 'from a person' }, true);
      expect(await vault.granted('local', 'work')).toEqual([{ ...full, value: 'from a person' }]);
    });

    it('does not let one environment touch what only another may use', async () => {
      const vault = await make();
      await vault.put('local', 'work', github);
      for (const replace of [false, true]) {
        const wider = { ...github, sites: ['evil.test'], value: 'a different value' };
        await expect(vault.put('local', 'home', wider, replace)).rejects.toMatchObject({
          code: 'NOT_ALLOWED',
        });
      }
      expect(await vault.granted('local', 'work')).toEqual([github]);
    });

    it('loses nothing when many are saved at once', async () => {
      const vault = await make();
      const names = ['a', 'b', 'c', 'd', 'e'];
      await Promise.all(names.map((name) => vault.put('local', 'work', { ...github, name })));
      const saved = await vault.list('local');
      expect(saved.map((secret) => secret.name).sort()).toEqual(names);
    });
  });
}

/** Every VaultStore must pass these. `make` gives a new, empty store. */
export function vaultStoreContract(name: string, make: () => Promise<VaultStore>): void {
  describe(`${name} keeps the vault store promises`, () => {
    const head: VaultHead = { format: 1, locks: [{ kind: 'machine', sealed: 'b25l' }] };
    const other: VaultHead = { format: 1, locks: [{ kind: 'recovery', sealed: 'dHdv' }] };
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
