import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VaultOpener, VaultStore } from '@matcha/core';
import { type Lock, type VaultItem, vaultHead, vaultItem } from '@matcha/protocol';
import { vaultStoreContract } from '@matcha/testkit';
import { afterAll, describe, expect, it } from 'vitest';
import {
  type LockProof,
  makeLock,
  newCode,
  newVaultKey,
  openItem,
  openLock,
  readHead,
  sealItem,
} from '../src/index.ts';
import example from './example-1.json' with { type: 'json' };
import { SqliteStore } from './sqlite-store.ts';

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
const newPath = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-store-'));
  folders.push(folder);
  return join(folder, 'vault.db');
};

vaultStoreContract('A plain database', async () => new SqliteStore(await newPath()));

const { vault, code, password } = example;
const key = Uint8Array.from(Buffer.from(example.key, 'hex'));
const item = vaultItem.parse(example.item);
const head = readHead(example.head);
const lockOf = (kind: Lock['kind']) => head.locks.find((lock) => lock.kind === kind) as Lock;

describe('format 1', () => {
  it('opens forever', async () => {
    expect(openItem(key, vault, example.box)).toEqual(example.item);
    const proofs: LockProof[] = [
      { kind: 'password', password, secretKey: code },
      { kind: 'recovery', code },
      { kind: 'machine', code },
    ];
    for (const proof of proofs) {
      const opened = await openLock(lockOf(proof.kind), vault, proof);
      expect(opened && Uint8Array.from(opened), proof.kind).toEqual(key);
    }
  });

  it('opens an item only in its own place', () => {
    const box = sealItem(key, vault, 4, item);
    expect(openItem(key, vault, box)).toEqual(item);
    expect(openItem(key, vault, { id: item.id, revision: 5 })).toBeUndefined();
    for (const [wrong, where] of [
      [{ ...box, id: 'another' }, vault],
      [{ ...box, revision: 5 }, vault],
      [{ ...box, sealed: `A${box.sealed.slice(1)}`.replace(/^AA/, 'AB') }, vault],
      [{ ...box, sealed: '' }, vault],
      [box, 'another-vault'],
    ] as const) {
      expect(() => openItem(key, where, wrong)).toThrow(/changed from outside/);
    }
    expect(() => openItem(newVaultKey(), vault, box)).toThrow(/changed from outside/);
  });

  it('does not show that one password is longer than another', () => {
    const { code: _, passkeys: __, ...small } = item;
    const sizes = ['short one', 'a longer one, with many words'].map(
      (value) => sealItem(key, vault, 1, { ...small, value }).sealed.length,
    );
    expect(sizes[0]).toBe(sizes[1]);
  });

  it('needs the password and the secret key, and does not mind how the key is typed', async () => {
    const lock = lockOf('password');
    const typed = code.toLowerCase().replaceAll('-', ' ');
    const good = { kind: 'password', password, secretKey: typed } as const;
    expect(await openLock(lock, vault, good)).toBeDefined();
    for (const wrong of [
      { ...good, password: 'password' },
      { ...good, secretKey: newCode() },
      { kind: 'recovery', code } as const,
    ]) {
      expect(await openLock(lock, vault, wrong)).toBeUndefined();
    }
    expect(await openLock(lock, 'another-vault', good)).toBeUndefined();
  });

  it('makes codes that differ, and can be written down', () => {
    const codes = new Set(Array.from({ length: 100 }, newCode));
    expect(codes.size).toBe(100);
    for (const one of codes) expect(one).toMatch(/^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
  });

  it('refuses what it does not know, and loses nothing silently', () => {
    expect(() => readHead({ format: 2, anything: 'new' })).toThrow(/newer Matcha/);
    const { locks } = head;
    for (const wrong of [
      undefined,
      { format: 1, locks: [] },
      { format: 1, locks: [locks[1], locks[1]] },
      { format: 1, locks, more: true },
    ]) {
      expect(() => readHead(wrong)).toThrow();
    }
    expect(vaultItem.safeParse({ ...item, more: true }).success).toBe(false);
  });
});

/** The smallest thing that follows the rules of docs/11-vault-protocol.md. */
class Reader {
  readonly #store: VaultStore;
  #key: Uint8Array | undefined;

  constructor(store: VaultStore, key?: Uint8Array) {
    this.#store = store;
    this.#key = key;
  }

  async unlock(open: (lock: Lock) => Promise<Uint8Array | undefined>): Promise<boolean> {
    const now = await this.#store.read(vault);
    for (const lock of now ? readHead(now.head).locks : []) this.#key ??= await open(lock);
    return this.#key !== undefined;
  }

  async items(): Promise<VaultItem[]> {
    const now = await this.#store.read(vault);
    return (now?.boxes ?? []).flatMap((box) => openItem(this.#held(), vault, box) ?? []);
  }

  /** `work` runs again when someone else wrote first. */
  async change(work: (items: VaultItem[]) => VaultItem[]): Promise<number> {
    for (let tries = 1; ; tries++) {
      const after = (await this.#store.read(vault))?.revision ?? 0;
      const changed = work(await this.items());
      const boxes = changed.map((one) => sealItem(this.#held(), vault, after + 1, one));
      if (await this.#store.write(vault, { after, boxes })) return tries;
    }
  }

  /** New locks always come with a new vault key, so nothing that opened it before still does. */
  async relock(locks: (key: Uint8Array) => Promise<Lock[]>): Promise<void> {
    const after = (await this.#store.read(vault))?.revision ?? 0;
    const items = after ? await this.items() : [];
    const key = newVaultKey();
    const head = vaultHead.parse({ format: 1, locks: await locks(key) });
    const boxes = items.map((one) => sealItem(key, vault, after + 1, one));
    if (!(await this.#store.write(vault, { after, head, boxes }))) throw new Error('Try again');
    this.#key = key;
  }

  #held(): Uint8Array {
    if (!this.#key) throw new Error('Locked');
    return this.#key;
  }
}

describe('the life of a vault', () => {
  it('starts alone, gets a password, and is opened again with either of two proofs', async () => {
    const store = new SqliteStore(await newPath());
    const machine: LockProof = { kind: 'machine', code: newCode() };
    const first = new Reader(store);
    await first.relock(async (key) => [await makeLock(key, vault, machine)]);
    await first.change(() => [item]);

    // After a restart in the night, it opens by itself.
    const night = new Reader(store);
    expect(await night.unlock((lock) => openLock(lock, vault, machine))).toBe(true);
    expect(await night.items()).toEqual([item]);

    const known: LockProof = { kind: 'password', password: 'tea at four', secretKey: newCode() };
    const paper: LockProof = { kind: 'recovery', code: newCode() };
    await night.relock((key) =>
      Promise.all([makeLock(key, vault, known), makeLock(key, vault, paper)]),
    );
    const opens = (proof: LockProof) => new Reader(store).unlock((l) => openLock(l, vault, proof));
    expect(await opens(machine)).toBe(false);
    expect(await opens({ ...known, password: 'tea at five' })).toBe(false);
    expect(await opens(known)).toBe(true);
    expect(await opens(paper)).toBe(true);

    // Whoever kept the old vault key can't read on.
    await expect(first.items()).rejects.toThrow(/changed from outside/);
    expect(await night.items()).toEqual([item]);
  });

  it('opens with a key service, which is how the cloud does it', async () => {
    const inside = new Map<string, Uint8Array>();
    const service: VaultOpener = {
      async lock(vault, key) {
        inside.set(`${vault} 1`, key);
        return { kind: 'cloud', key: 'customer-keys', sealed: '1' };
      },
      open: async (vault, lock) =>
        lock.kind === 'cloud' ? inside.get(`${vault} ${lock.sealed}`) : undefined,
    };
    const store = new SqliteStore(await newPath());
    await new Reader(store).relock(async (key) => [await service.lock(vault, key)]);
    const worker = new Reader(store);
    expect(await worker.unlock((lock) => service.open(vault, lock))).toBe(true);
    await worker.change(() => [item]);
    expect(await worker.items()).toEqual([item]);
  });

  it('loses nothing when two write at once, from two connections', async () => {
    const path = await newPath();
    const one = new SqliteStore(path);
    const key = newVaultKey();
    const lock = await makeLock(key, vault, { kind: 'machine', code: newCode() });
    await one.write(vault, { after: 0, head: { format: 1, locks: [lock] } });
    const add = (id: string) => () => [{ ...item, id, name: id }];
    const tries = await Promise.all(
      ['a', 'b', 'c', 'd'].map((id, i) =>
        new Reader(i % 2 ? one : new SqliteStore(path), key).change(add(id)),
      ),
    );
    expect(Math.max(...tries)).toBeGreaterThan(1);
    const names = (await new Reader(one, key).items()).map(({ name }) => name);
    expect(names.sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('gives the database nothing to read', async () => {
    const path = await newPath();
    const reader = new Reader(new SqliteStore(path));
    const proof: LockProof = { kind: 'machine', code: newCode() };
    await reader.relock(async (key) => [await makeLock(key, vault, proof)]);
    await reader.change(() => [item]);
    const files = [path, `${path}-wal`].map((file) => readFile(file, 'latin1'));
    const all = (await Promise.all(files)).join('');
    expect(all).toContain('machine');
    for (const word of ['github.com', 'correct horse', 'username']) {
      expect(all).not.toContain(word);
    }
  });
});
