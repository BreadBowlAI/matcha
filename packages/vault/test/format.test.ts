import { type VaultItem, vaultItem } from '@matcha/protocol';
import { describe, expect, it } from 'vitest';
import { makeLock, newVaultKey, openItem, openLock, readHead, sealItem } from '../src/format.ts';
import { codeHolder, newCode, passwordHolder } from '../src/holders.ts';
import first from './example-1.json' with { type: 'json' };
import example from './example-2.json' with { type: 'json' };

const { vault, code, password } = example;
const key = Uint8Array.from(Buffer.from(example.key, 'hex'));
const item: VaultItem = vaultItem.parse(example.item);
const head = readHead(example.head);

describe('the format', () => {
  it.each([first, example])('opens forever: $head.format', async (one) => {
    expect(openItem(key, vault, one.box)).toEqual(one.item);
    for (const holder of [passwordHolder('person', password, code), codeHolder('paper', code)]) {
      const opened = await openLock(readHead(one.head), vault, holder);
      expect(opened && Uint8Array.from(opened), holder.name).toEqual(key);
    }
  });

  it('opens an item only in its own place', () => {
    const box = sealItem(key, vault, 4, item);
    expect(openItem(key, vault, box)).toEqual(item);
    expect(openItem(key, vault, { id: item.id, revision: 5 })).toBeUndefined();
    for (const [wrong, where] of [
      [{ ...box, id: 'another' }, vault],
      [{ ...box, revision: 5 }, vault],
      [{ ...box, sealed: sealItem(newVaultKey(), vault, 4, item).sealed }, vault],
      [{ ...box, sealed: '' }, vault],
      [box, 'another-vault'],
    ] as const) {
      expect(() => openItem(key, where, wrong)).toThrow(/changed from outside/);
    }
  });

  it('does not show that one password is longer than another', () => {
    const { code: _, passkeys: __, ...small } = item;
    const sizes = ['short one', 'a longer one, with many words'].map(
      (value) => sealItem(key, vault, 1, { ...small, value }).sealed.length,
    );
    expect(sizes[0]).toBe(sizes[1]);
  });

  it('needs the password and the secret key, and does not mind how a code is typed', async () => {
    const typed = code.toLowerCase().replaceAll('-', ' ');
    expect(await openLock(head, vault, passwordHolder('person', password, typed))).toBeDefined();
    for (const wrong of [
      passwordHolder('person', 'another password', code),
      passwordHolder('person', password, newCode()),
      codeHolder('person', code),
      codeHolder('paper', newCode()),
      codeHolder('nobody', code),
    ]) {
      expect(await openLock(head, vault, wrong)).toBeUndefined();
    }
    expect(await openLock(head, 'another-vault', codeHolder('paper', code))).toBeUndefined();
  });

  it('works with a key service, which is how the cloud does it', async () => {
    // It gives out new keys, and later opens only its own notes about them.
    const inside = new Map<string, Uint8Array>();
    const service = {
      name: 'cloud',
      async key(vault: string, hint = `${vault} ${inside.size}`) {
        const key = inside.get(hint) ?? newVaultKey();
        inside.set(hint, key);
        return { key, hint };
      },
    };
    const made = await makeLock(key, vault, service);
    expect(made).toMatchObject({ holder: 'cloud', hint: 'example-vault 0' });
    const opened = await openLock({ locks: [made] }, vault, service);
    expect(opened && Uint8Array.from(opened)).toEqual(key);
  });

  it('makes codes that differ, and can be written down', () => {
    const codes = new Set(Array.from({ length: 100 }, newCode));
    expect(codes.size).toBe(100);
    for (const one of codes) expect(one).toMatch(/^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/);
  });

  it('refuses what it does not know, and loses nothing silently', () => {
    expect(() => readHead({ format: 3, anything: 'new' })).toThrow(/newer Matcha/);
    const [one] = head.locks;
    for (const wrong of [
      undefined,
      { ...head, locks: [] },
      { ...head, locks: [one, one] },
      { ...head, more: true },
    ]) {
      expect(() => readHead(wrong)).toThrow();
    }
    expect(vaultItem.safeParse({ ...item, more: true }).success).toBe(false);
  });
});
