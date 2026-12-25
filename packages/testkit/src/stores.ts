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

type Seed = Secret & { tenant: string; environments: string[] };

/** Every Vault must pass these. `make` gives a vault holding exactly these secrets. */
export function vaultContract(name: string, make: (secrets: Seed[]) => Promise<Vault>): void {
  describe(`${name} keeps the vault promises`, () => {
    const seed = (more: Partial<Seed>): Seed => ({
      tenant: 'local',
      environments: ['work'],
      name: 'github',
      kind: 'login',
      sites: ['github.com'],
      username: 'sam',
      value: 'a long secret value',
      ...more,
    });

    it('shows names without values', async () => {
      const vault = await make([seed({})]);
      const names = await vault.names('local', 'work');
      expect(names).toEqual([
        { name: 'github', kind: 'login', sites: ['github.com'], username: 'sam' },
      ]);
      expect(JSON.stringify(names)).not.toContain('a long secret value');
    });

    it('gives a secret only to its own environments and tenant', async () => {
      const vault = await make([
        seed({}),
        seed({ name: 'other-env', environments: ['home'] }),
        seed({ name: 'other-tenant', tenant: 'someone-else' }),
      ]);
      const granted = await vault.granted('local', 'work');
      expect(granted.map((secret) => secret.name)).toEqual(['github']);
      expect(granted[0]?.value).toBe('a long secret value');
    });
  });
}
