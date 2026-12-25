import { globSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { newMap, type PageKind, parseMap, withPage } from '@matcha/blanks';
import { environmentContract } from '@matcha/testkit';
import { afterAll, describe, expect, it } from 'vitest';
import { FileKeys, FileTimeline, FolderEnvironments, FolderMaps, takeLock } from '../src/index.ts';

const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
const newFolder = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'matcha-local-'));
  folders.push(folder);
  return folder;
};

environmentContract('FolderEnvironments', async () => new FolderEnvironments(await newFolder()));

describe('a lock', () => {
  const race = (lock: string) =>
    Promise.allSettled(Array.from({ length: 20 }, () => takeLock(lock, 'Busy.')));

  it('lets one in, however many come at once', async () => {
    const lock = join(await newFolder(), 'lock');
    const came = await race(lock);
    expect(came.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(came.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: { code: 'ENV_BUSY' },
    });
  });

  // Bigger than any real process number, and our own number from an earlier run in a container.
  it.each(['999999999 old', `${process.pid} an-earlier-run`, ''])(
    'left by a crash (%j) is cleared, and still lets only one in',
    async (left) => {
      const lock = join(await newFolder(), 'lock');
      if (left) await writeFile(lock, left);
      const came = await race(lock);
      expect(came.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    },
  );
});

describe('the log', () => {
  it('gives the newest events, only of the environments asked for', async () => {
    const log = new FileTimeline(join(await newFolder(), 'log.jsonl'));
    const add = (tenant: string, env: string, call: string) =>
      log.add({ tenant, env, call, at: 'now', agent: 'a', result: 'ok', ms: 1 });
    expect(await log.last('local', ['work'], 5)).toEqual([]);
    for (const call of ['one', 'two', 'three']) await add('local', 'work', call);
    await add('local', 'home', 'other');
    await add('someone-else', 'work', 'theirs');
    const last = async (which: 'all' | string[], count: number) =>
      (await log.last('local', which, count)).map(({ call }) => call);
    expect(await last(['work'], 2)).toEqual(['two', 'three']);
    expect(await last('all', 2)).toEqual(['three', 'other']);
  });
});

describe('keys', () => {
  it('works once created, stops once removed, and is never stored', async () => {
    const path = join(await newFolder(), 'keys.json');
    const keys = new FileKeys(path);
    const wanted = { agent: 'claude', environments: ['work'], may: 'act' } as const;
    const key = await keys.create({ ...wanted, environments: ['work'] });
    const who = await keys.authenticate(key);
    expect(who).toEqual({ tenant: 'local', ...wanted, key: expect.any(String) });
    expect(who?.key).not.toContain(key);
    expect(await readFile(path, 'utf8')).not.toContain(key);
    expect(await keys.authenticate(`${key}x`)).toBeUndefined();
    expect(await keys.allows(who?.key, 'work')).toBe(true);
    expect(await keys.allows(who?.key, 'home')).toBe(false);
    expect(await keys.allows(undefined, 'work')).toBe(false);
    await keys.remove('claude');
    expect(await keys.authenticate(key)).toBeUndefined();
    // Another key with the same name is another key. And only one that may act can start programs.
    const reads = await keys.create({ ...wanted, environments: 'all', may: 'read' });
    expect(await keys.allows(who?.key, 'work')).toBe(false);
    expect(await keys.allows((await keys.authenticate(reads))?.key, 'work')).toBe(false);
  });
});

describe('site maps', () => {
  const page = (address: string, name = 'title'): PageKind => ({
    ...{ address, finished: false, examples: [] },
    blanks: { [name]: { spots: [{ way: 'own', place: 'h1' }], lessons: 2, on: '2026-01-01' } },
  });
  const host = 'a.example.com';

  it('are kept per host, and only for you', async () => {
    const folder = join(await newFolder(), 'maps');
    const maps = new FolderMaps(folder);
    expect(await maps.find('local', host)).toBeUndefined();
    await maps.change('local', host, () => withPage(newMap(host), page('/x')));
    expect((await maps.find('local', host))?.pages).toEqual([page('/x')]);
    expect(await maps.find('local', 'b.example.com')).toBeUndefined();
    const { mode } = await stat(join(folder, 'example.com', `${host}.json`));
    expect(mode & 0o077).toBe(0);
  });

  it('lose nothing when many lessons come at once', async () => {
    const maps = new FolderMaps(await newFolder());
    const add = (index: number) =>
      maps.change('local', host, (map) => withPage(map ?? newMap(host), page(`/${index}`)));
    await Promise.all(Array.from({ length: 20 }, (_, index) => add(index)));
    expect((await maps.find('local', host))?.pages).toHaveLength(20);
  });

  it('put what was learned here on top of what came along', async () => {
    const [mine, builtIn] = [await newFolder(), await newFolder()];
    await new FolderMaps(builtIn).change('local', host, () =>
      withPage(withPage(newMap(host), page('/x')), page('/y')),
    );
    const maps = new FolderMaps(mine, [builtIn]);
    await maps.change('local', host, (map) => {
      expect(map).toBeUndefined();
      return withPage(newMap(host), page('/x', 'price'));
    });
    const found = await maps.find('local', host);
    expect(found?.pages.map(({ address }) => address)).toEqual(['/x', '/y']);
    expect(Object.keys(found?.pages[0]?.blanks ?? {}).sort()).toEqual(['price', 'title']);
  });

  it('are refused when they are broken, for another site, or somewhere else', async () => {
    const folder = await newFolder();
    const maps = new FolderMaps(folder);
    expect(await maps.find('local', '../../etc/passwd')).toBeUndefined();
    await expect(maps.change('local', '../x', () => newMap('x'))).rejects.toThrow(/not the name/);
    await mkdir(join(folder, 'example.com'));
    const path = join(folder, 'example.com', `${host}.json`);
    await writeFile(path, JSON.stringify(newMap('evil.test')));
    await expect(maps.find('local', host)).rejects.toThrow(/is for evil.test/);
    await writeFile(path, '{');
    await expect(maps.find('local', host)).rejects.toThrow(/is broken/);
  });

  it('come along for a few sites, and all of those are valid', async () => {
    const root = resolve(import.meta.dirname, '../../../maps');
    const files = globSync('*/*.json', { cwd: root });
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const map = parseMap(await readFile(join(root, file), 'utf8'), file);
      expect(file.endsWith(`/${map.site}.json`)).toBe(true);
    }
  });
});
