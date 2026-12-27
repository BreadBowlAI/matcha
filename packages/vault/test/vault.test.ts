import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ItemDraft, Secret } from '@matcha/core';
import { vaultContract, vaultStoreContract } from '@matcha/testkit';
import { afterAll, describe, expect, it } from 'vitest';
import { readHead } from '../src/format.ts';
import { codeHolder, isCode } from '../src/holders.ts';
import { newCode, SealedVault, SqliteStore } from '../src/index.ts';
import { OpenVault } from '../src/open-vault.ts';
import example from './example-1.json' with { type: 'json' };

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
const newPath = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-vault-'));
  folders.push(folder);
  return join(folder, 'vault.db');
};

/** The vault as this machine has it. Another `code` is another machine. */
const vaultAt = (path: string, code: string) =>
  new SealedVault({
    store: new SqliteStore(path),
    always: codeHolder('machine', code),
    secretKey: async () => code,
  });

vaultStoreContract('SqliteStore', async () => new SqliteStore(await newPath()));
vaultContract('SealedVault', async () => vaultAt(await newPath(), newCode()));

it('knows a real code from an empty or a short one', () => {
  const code = newCode();
  for (const typed of [code, `${code.toLowerCase().replaceAll('-', ' ')}\n`]) {
    expect(isCode(typed)).toBe(true);
  }
  for (const other of ['', '\n', 'secret', code.slice(1), `${code}A`]) {
    expect(isCode(other)).toBe(false);
  }
});

const work = { id: 'work' };
const password = 'tall green kettle';
const github: Secret = {
  name: 'github',
  kind: 'login',
  sites: ['github.com'],
  value: 'a long secret value',
};
const mine: ItemDraft = {
  ...{ name: 'my-bank', kind: 'login', sites: ['bank.test'], value: 'for nobody else' },
  ...{ only_me: true, environments: [] },
};

describe('the vault on this machine', () => {
  it('opens by itself after a restart, except for only-me secrets', async () => {
    const path = await newPath();
    const code = newCode();
    const before = vaultAt(path, code);
    await before.put('local', work, github);
    await before.choose('local', password);
    const desk = await before.open('local', { password });
    await desk?.save([mine]);
    await desk?.unlock('bank', []);
    expect(await before.everything('local')).toHaveLength(2);

    const after = vaultAt(path, code);
    expect(await after.granted('local', { id: 'work' })).toEqual([github]);
    expect(await after.onlyMe('local')).toBe('locked');
    expect(await after.everything('local')).toHaveLength(1);
    expect(await (await after.open('local', { password }))?.items()).toHaveLength(2);
  });

  it('shows nothing to whoever only has the file', async () => {
    const path = await newPath();
    const vault = vaultAt(path, newCode());
    await vault.put('local', work, github);
    const { recovery } = await vault.choose('local', password);
    await (await vault.open('local', { password }))?.save([mine]);
    const text = await readFile(path, 'latin1');
    expect(text).toContain('machine');
    for (const word of ['github.com', 'long secret', 'bank.test', 'for nobody', password]) {
      expect(text, word).not.toContain(word);
    }
    expect(text).not.toContain(recovery);
    expect((await stat(path)).mode & 0o777).toBe(0o600);

    // Even the right password needs the code of this machine.
    const thief = vaultAt(path, newCode());
    await expect(thief.list('local')).rejects.toMatchObject({ code: 'LOCKED', next: 'vault' });
    expect(await thief.open('local', { password })).toBeUndefined();
  });

  it('comes along to a new machine with the recovery code', async () => {
    const path = await newPath();
    const old = vaultAt(path, newCode());
    await old.put('local', work, github);
    const { recovery } = await old.choose('local', password);
    await (await old.open('local', { password }))?.save([mine]);

    const code = newCode();
    const moved = vaultAt(path, code);
    await expect(moved.granted('local', { id: 'work' })).rejects.toMatchObject({ code: 'LOCKED' });
    expect(await moved.setPassword('local', { recovery }, 'another password')).toBe(true);
    expect(await moved.granted('local', { id: 'work' })).toEqual([github]);
    expect(await vaultAt(path, code).granted('local', { id: 'work' })).toEqual([github]);
    const desk = await moved.open('local', { password: 'another password' });
    expect(await desk?.items()).toHaveLength(2);
  });

  it('takes a vault from before along to the newest format, once something changes in it', async () => {
    const path = await newPath();
    const store = new SqliteStore(path);
    const { vault, head, box } = example;
    const [older, key] = [readHead(head), Uint8Array.from(Buffer.from(example.key, 'hex'))];
    await store.write(vault, { after: 0, head: older });
    for (let after = 1; after < box.revision - 1; after++) await store.write(vault, { after });
    await store.write(vault, { after: box.revision - 1, boxes: [box] });

    const open = new OpenVault(store, vault, key, older);
    await open.refresh();
    expect(open.items).toEqual([example.item]);
    expect((await store.read(vault))?.head).toEqual(older);
    await open.change((items) => ({ put: items.map((item) => ({ ...item, tags: ['tea'] })) }));
    expect((await store.read(vault))?.head).toEqual({ ...older, format: 2 });
    const again = new OpenVault(store, vault, key, older);
    await again.refresh();
    expect(again.items).toEqual([{ ...example.item, tags: ['tea'] }]);
  });

  it('is one vault for two programs that write at the same moment', async () => {
    const path = await newPath();
    const code = newCode();
    const both = [vaultAt(path, code), vaultAt(path, code)];
    const names = Array.from({ length: 12 }, (_, at) => `login-${at}`);
    await Promise.all(
      names.map((name, at) => both[at % 2]?.put('local', work, { ...github, name })),
    );
    for (const vault of both) expect(await vault.list('local')).toHaveLength(12);

    // One makes new keys, and the other goes on with them.
    await both[0]?.choose('local', password);
    await both[0]?.renew('local', password);
    expect(await both[1]?.list('local')).toHaveLength(12);
    await both[1]?.put('local', work, github);
    expect(await both[0]?.list('local')).toHaveLength(13);
  });

  it('can be put right after a stop halfway through making new keys', async () => {
    const path = await newPath();
    const code = newCode();
    let stopped = false;
    const store = new SqliteStore(path);
    const write = store.write.bind(store);
    store.write = async (vault, change) => {
      if (stopped && vault.endsWith('-agents')) throw new Error('The lights went out.');
      return write(vault, change);
    };
    const options = { always: codeHolder('machine', code), secretKey: async () => code };
    const vault = new SealedVault({ store, ...options });
    await vault.put('local', work, github);
    await vault.choose('local', password);
    stopped = true;
    await expect(vault.renew('local', password)).rejects.toThrow('The lights went out.');

    const after = vaultAt(path, code);
    expect(await after.granted('local', { id: 'work' })).toEqual([github]);
    expect(await (await after.open('local', { password }))?.items()).toHaveLength(1);
    // The way in from one vault to the other is back, so another machine can use it.
    const { recovery } = (await after.renew('local', password)) ?? { recovery: '' };
    const other = vaultAt(path, newCode());
    expect(await (await other.open('local', { recovery }))?.items()).toHaveLength(1);
  });
});
