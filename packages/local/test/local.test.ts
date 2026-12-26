import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { globSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { newMap, type PageKind, parseMap, withPage } from '@matcha/blanks';
import { environmentContract } from '@matcha/testkit';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FileKeys,
  FileTimeline,
  FolderEnvironments,
  FolderManifests,
  FolderMaps,
  takeLock,
} from '../src/index.ts';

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

  it('lets one in, however many come at once, and the next one after that', async () => {
    const lock = join(await newFolder(), 'lock.db');
    const came = await race(lock);
    const [first, ...others] = came.filter((one) => one.status === 'fulfilled');
    expect(others).toEqual([]);
    expect(came.find(({ status }) => status === 'rejected')).toMatchObject({
      reason: { code: 'ENV_BUSY' },
    });
    await first?.value();
    const again = await race(lock);
    expect(again.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  });

  it('is free again when the process that had it is killed', async () => {
    const lock = join(await newFolder(), 'lock.db');
    const other = spawn(process.execPath, [
      '--input-type=module',
      '--eval',
      `import { takeLock } from ${JSON.stringify(resolve(import.meta.dirname, '../src/lock.ts'))};
       await takeLock(${JSON.stringify(lock)}, 'Busy.');
       console.log('It is mine');
       setInterval(() => {}, 1000);`,
    ]);
    await once(other.stdout, 'data');
    await expect(takeLock(lock, 'Busy.')).rejects.toMatchObject({ code: 'ENV_BUSY' });
    other.kill('SIGKILL');
    await once(other, 'exit');
    const release = await takeLock(lock, 'Busy.');
    await release();
  });
});

describe('an environment', () => {
  const saved = { tenant: 'local', id: 'work', settings: { locale: 'en-GB' }, only_me: true };
  const open = async (content: object) => {
    const root = await newFolder();
    await mkdir(join(root, 'work'));
    await writeFile(join(root, 'work', 'environment.json'), JSON.stringify(content));
    return (await new FolderEnvironments(root).list('local'))[0];
  };

  it('opens when it was made before there were format numbers, and with one', async () => {
    expect(await open(saved)).toMatchObject(saved);
    expect(await open({ format: 1, ...saved })).toMatchObject(saved);
  });

  it('is refused when a newer Matcha made it', async () => {
    await expect(open({ format: 2, ...saved })).rejects.toThrow(
      'A newer Matcha made the environment work. Update this one.',
    );
  });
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

  /** The key is "matcha_example". */
  const first = {
    ...{ agent: 'claude', environments: 'all', may: 'act' },
    hash: 'fc7e95f91db7254f5febf82e5db6ead1af3379962faad255eb0c5a63ee25ce20',
  };

  it('from before there were format numbers still work', async () => {
    const path = join(await newFolder(), 'keys.json');
    await writeFile(path, JSON.stringify([first]));
    const keys = new FileKeys(path);
    expect(await keys.authenticate('matcha_example')).toMatchObject({ agent: 'claude' });
    await keys.create({ agent: 'other', environments: 'all', may: 'read' });
    expect(await keys.authenticate('matcha_example')).toMatchObject({ agent: 'claude' });
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      format: 1,
      keys: [first, {}],
    });
  });

  it('keep what only a newer Matcha knows, and stop when that says it matters', async () => {
    const path = join(await newFolder(), 'keys.json');
    const newer = { ...first, note: 'For the shop' };
    await writeFile(path, JSON.stringify({ format: 1, keys: [newer] }));
    const keys = new FileKeys(path);
    await keys.create({ agent: 'other', environments: 'all', may: 'read' });
    expect(JSON.parse(await readFile(path, 'utf8')).keys[0]).toEqual(newer);

    const important = JSON.stringify({ format: 2, keys: [{ ...first, ends_at: '2027-01-01' }] });
    await writeFile(path, important);
    const refused = /A newer Matcha made the list of keys/;
    await expect(keys.authenticate('matcha_example')).rejects.toThrow(refused);
    await expect(keys.remove('claude')).rejects.toThrow(refused);
    expect(await readFile(path, 'utf8')).toBe(important);
  });
});

describe('manifests', () => {
  it('are files that a person can open, and that an editor can check', async () => {
    const folder = join(await newFolder(), 'manifests');
    const manifests = new FolderManifests(folder);
    expect(await manifests.all('local')).toEqual([]);
    await manifests.write('local', 'b.test', 'two');
    await manifests.write('local', 'a.test:80', 'one');
    await manifests.write('local', 'b.test', 'three');
    expect(await manifests.all('local')).toEqual([
      { site: 'a.test:80', code: 'one', place: join(folder, 'a.test:80.ts') },
      { site: 'b.test', code: 'three', place: join(folder, 'b.test.ts') },
    ]);
    expect(await readFile(join(folder, 'matcha.d.ts'), 'utf8')).toContain("module 'matcha'");
    expect(JSON.parse(await readFile(join(folder, 'tsconfig.json'), 'utf8'))).toBeTypeOf('object');
    expect((await stat(join(folder, 'b.test.ts'))).mode & 0o077).toBe(0);
    // Theirs to change or to throw away, and that counts at once.
    await writeFile(join(folder, 'b.test.ts'), 'by hand');
    await rm(join(folder, 'a.test:80.ts'));
    expect(await manifests.all('local')).toMatchObject([{ site: 'b.test', code: 'by hand' }]);
  });

  it('can not be written anywhere else, and say so when nobody can read them', async () => {
    const folder = join(await newFolder(), 'manifests');
    const manifests = new FolderManifests(folder);
    for (const site of ['../a', 'a/b', '.', '', 'a\\b', 'A.test', 'matcha.d.ts/..', '/etc/a']) {
      await expect(manifests.write('local', site, ''), site).rejects.toThrow(/not the name/);
    }
    expect(await manifests.all('local')).toEqual([]);
    await mkdir(join(folder, 'a.test.ts'), { recursive: true });
    await expect(manifests.all('local')).rejects.toThrow();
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
