import type { EnvironmentStore, Secret, Vault } from '@matcha/core';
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

    it('shows names without values', async () => {
      const vault = await make();
      await vault.put('local', 'work', github, false);
      const { value, ...info } = github;
      const names = await vault.names('local', 'work');
      expect(names).toEqual([info]);
      expect(JSON.stringify(names)).not.toContain(value);
    });

    it('gives a secret only to its own environment and tenant', async () => {
      const vault = await make();
      await vault.put('local', 'work', github, false);
      await vault.put('local', 'home', { ...github, value: 'another value' }, false);
      await vault.put('someone-else', 'work', { ...github, name: 'theirs' }, false);
      expect(await vault.granted('local', 'work')).toEqual([github]);
      expect(await vault.granted('local', 'empty')).toEqual([]);
    });

    it('replaces a secret only when told to', async () => {
      const vault = await make();
      await vault.put('local', 'work', github, false);
      const wider = { ...github, sites: ['evil.test'], value: 'a different value' };
      await expect(vault.put('local', 'work', wider, false)).rejects.toMatchObject({
        code: 'NEEDS_PERSON',
      });
      expect(await vault.granted('local', 'work')).toEqual([github]);
      await vault.put('local', 'work', wider, true);
      expect(await vault.granted('local', 'work')).toEqual([wider]);
    });

    it('loses nothing when many are saved at once', async () => {
      const vault = await make();
      const names = ['a', 'b', 'c', 'd', 'e'];
      await Promise.all(
        names.map((name) => vault.put('local', 'work', { ...github, name }, false)),
      );
      const saved = await vault.names('local', 'work');
      expect(saved.map((secret) => secret.name).sort()).toEqual(names);
    });
  });
}
