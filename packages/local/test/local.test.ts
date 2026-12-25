import { globSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseSheet } from '@matcha/shortcuts';
import { environmentContract } from '@matcha/testkit';
import { afterAll, describe, expect, it } from 'vitest';
import { FileKeys, FolderEnvironments, FolderSheets } from '../src/index.ts';

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
const newFolder = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-local-'));
  folders.push(folder);
  return folder;
};

environmentContract('FolderEnvironments', async () => new FolderEnvironments(await newFolder()));

describe('a lock left by a crash', () => {
  it('is cleared', async () => {
    const root = await newFolder();
    const store = new FolderEnvironments(root);
    await store.create({ tenant: 'local', id: 'work', settings: {} });
    // Bigger than any real process number.
    await writeFile(join(root, 'work', 'lock'), '999999999');
    await (await store.lease('local', 'work')).release();
  });
});

describe('keys', () => {
  it('works once created, stops once removed, and is never stored', async () => {
    const path = join(await newFolder(), 'keys.json');
    const keys = new FileKeys(path);
    const key = await keys.create({ agent: 'claude', environments: ['work'], may: 'read' });
    expect(await keys.authenticate(key)).toEqual({
      tenant: 'local',
      agent: 'claude',
      environments: ['work'],
      may: 'read',
    });
    expect(await readFile(path, 'utf8')).not.toContain(key);
    expect(await keys.authenticate(`${key}x`)).toBeUndefined();
    await keys.remove('claude');
    expect(await keys.authenticate(key)).toBeUndefined();
  });
});

describe('cheat sheets', () => {
  const sheet = (site: string) => `version: 1\nsite: ${site}\nsigned_out: { url_includes: /in }`;

  it('finds a host and its shared rules, and lets the owner win', async () => {
    const [mine, builtIn] = [await newFolder(), await newFolder()];
    for (const folder of [mine, builtIn]) await mkdir(join(folder, 'example.com'));
    await writeFile(join(builtIn, 'example.com', 'a.example.com.yaml'), sheet('a.example.com'));
    await writeFile(join(builtIn, 'example.com', '_shared.yaml'), sheet('example.com'));
    const sheets = new FolderSheets([mine, builtIn]);
    expect(await sheets.find('a.example.com')).toMatchObject({
      own: { site: 'a.example.com' },
      shared: { site: 'example.com' },
    });
    expect((await sheets.find('b.example.com')).own).toBeUndefined();
    expect(await sheets.find('../../etc/passwd')).toEqual({});

    await writeFile(join(mine, 'example.com', 'a.example.com.yaml'), sheet('evil.test'));
    await expect(sheets.find('a.example.com')).rejects.toThrow(/is for evil.test/);
  });

  it('ships only valid sheets', async () => {
    const root = resolve(import.meta.dirname, '../../../sheets');
    const files = globSync('*/*.yaml', { cwd: root });
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) parseSheet(await readFile(join(root, file), 'utf8'), file);
  });
});
