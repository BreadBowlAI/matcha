import { globSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseSheet } from '@matcha/shortcuts';
import { environmentContract } from '@matcha/testkit';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FileKeys,
  FilePerson,
  FileTimeline,
  FolderEnvironments,
  FolderSheets,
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

describe("the person's code", () => {
  it('can be picked once, and is never stored', async () => {
    const path = join(await newFolder(), 'person.json');
    const person = new FilePerson(path);
    expect(await person.known()).toBe(false);
    await expect(person.choose('local', '123')).rejects.toThrow(/at least 6/);
    await person.choose('local', 'green tea');
    expect(await person.check('local', 'green tea')).toBe(true);
    expect(await person.check('local', 'black tea')).toBe(false);
    await expect(person.choose('local', 'agent code')).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    expect(await readFile(path, 'utf8')).not.toContain('green tea');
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
    expect(await sheets.find('local', 'a.example.com')).toMatchObject({
      own: { site: 'a.example.com' },
      shared: { site: 'example.com' },
    });
    expect((await sheets.find('local', 'b.example.com')).own).toBeUndefined();
    expect(await sheets.find('local', '../../etc/passwd')).toEqual({});

    await writeFile(join(mine, 'example.com', 'a.example.com.yaml'), sheet('evil.test'));
    await expect(sheets.find('local', 'a.example.com')).rejects.toThrow(/is for evil.test/);
  });

  it("keeps an agent's own sheet, which then wins", async () => {
    const [mine, builtIn] = [await newFolder(), await newFolder()];
    await mkdir(join(builtIn, 'example.com'));
    await writeFile(join(builtIn, 'example.com', 'a.example.com.yaml'), sheet('a.example.com'));
    const sheets = new FolderSheets([mine, builtIn]);
    const better = parseSheet(sheet('a.example.com').replace('/in', '/login'));
    await sheets.save('local', better);
    expect((await sheets.find('local', 'a.example.com')).own).toEqual(better);
  });

  it('ships only valid sheets', async () => {
    const root = resolve(import.meta.dirname, '../../../sheets');
    const files = globSync('*/*.yaml', { cwd: root });
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) parseSheet(await readFile(join(root, file), 'utf8'), file);
  });
});
