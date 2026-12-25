import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vaultContract } from '@matcha/testkit';
import { afterAll, describe, expect, it } from 'vitest';
import { FileVault, type StoredSecret } from '../src/index.ts';

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
const newPath = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-vault-'));
  folders.push(folder);
  return join(folder, 'vault.json');
};
const passphrase = 'a good passphrase';
const secret: StoredSecret = {
  tenant: 'local',
  environments: ['work'],
  name: 'github',
  kind: 'login',
  sites: ['github.com'],
  value: 'a long secret value',
};

vaultContract('FileVault', async (secrets) => {
  const vault = new FileVault({ path: await newPath(), passphrase });
  for (const item of secrets) await vault.put(item);
  return vault;
});

describe('the vault file', () => {
  it('opens again with the right passphrase only, and shows nothing without it', async () => {
    const path = await newPath();
    await new FileVault({ path, passphrase }).put(secret);
    const text = await readFile(path, 'utf8');
    for (const word of ['github', 'long secret']) expect(text).not.toContain(word);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await new FileVault({ path, passphrase }).granted('local', 'work')).toHaveLength(1);
    await expect(new FileVault({ path, passphrase: 'wrong passphrase' }).check()).rejects.toThrow(
      /Wrong passphrase/,
    );
  });

  it('notices when the file was changed', async () => {
    const path = await newPath();
    await new FileVault({ path, passphrase }).put(secret);
    const file = JSON.parse(await readFile(path, 'utf8'));
    const data = Buffer.from(file.data, 'base64');
    data[20] = (data[20] ?? 0) ^ 1;
    await writeFile(path, JSON.stringify({ ...file, data: data.toString('base64') }));
    await expect(new FileVault({ path, passphrase }).check()).rejects.toThrow(/was changed/);
  });

  it('replaces, removes, and sees changes made by another process', async () => {
    const path = await newPath();
    const [one, two] = [new FileVault({ path, passphrase }), new FileVault({ path, passphrase })];
    await one.put(secret);
    await two.put({ ...secret, value: 'a brand new value' });
    expect((await one.granted('local', 'work')).map(({ value }) => value)).toEqual([
      'a brand new value',
    ]);
    await one.remove('local', 'github');
    expect(await two.granted('local', 'work')).toEqual([]);
  });

  it('refuses secrets it could not protect', async () => {
    const vault = new FileVault({ path: await newPath(), passphrase });
    await expect(vault.put({ ...secret, value: '1234' })).rejects.toThrow(/Too short/);
    await expect(vault.put({ ...secret, sites: ['github.io'] })).rejects.toThrow(/strangers/);
    await expect(vault.put({ ...secret, sites: ['https://github.com/'] })).rejects.toThrow(/host/);
    await expect(vault.put({ ...secret, sites: [] })).rejects.toThrow();
  });
});
