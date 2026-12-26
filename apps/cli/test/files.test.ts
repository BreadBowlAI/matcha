import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FromPage } from '@matcha/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { carry, needsDisk, type Saved, safeName } from '../src/files.ts';

const from = (name: string, text = 'hello'): FromPage => ({
  name,
  data: btoa(text),
  size: text.length,
  hidden: [],
});

describe('files on the disk', () => {
  let folder: string;
  const at = (name: string) => join(folder, name);
  const save = async (files: FromPage[], to?: string) => {
    const output = await carry('download', { tab: 't1', to }, async () => ({ files }));
    return output.files as unknown as Saved[];
  };

  beforeAll(async () => {
    folder = await realpath(await mkdtemp(join(tmpdir(), 'matcha-files-')));
    vi.stubEnv('MATCHA_HOME', at('home'));
    // The other tests use the usual one at the same time.
    vi.stubEnv('TMPDIR', at('tmp'));
    await mkdir(at('tmp'));
    await mkdir(at('home'));
    await writeFile(at('home/vault.db'), 'secrets');
    await writeFile(at('cv.pdf'), 'I am Ada');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
  });

  it('are read for a page, by name', async () => {
    const call = vi.fn(async () => ({}));
    await carry('upload', { tab: 't1', ref: 'e3', files: [at('cv.pdf')] }, call);
    const file = { name: 'cv.pdf', data: btoa('I am Ada') };
    expect(call).toHaveBeenLastCalledWith({ tab: 't1', ref: 'e3', files: [file] });
    const steps = ['Name=Ada', `file:Resume=${at('cv.pdf')}`, 'Send'];
    await carry('do', { tab: 't1', steps }, call);
    expect(call).toHaveBeenLastCalledWith({ tab: 't1', steps, files: [file] });
  });

  it('are not read when that can not be meant, and then nothing is asked for', async () => {
    const call = vi.fn(async () => ({}));
    const give = (...files: string[]) => carry('upload', { tab: 't1', ref: 'e3', files }, call);
    await symlink(at('home'), at('link'));
    await expect(give(at('cv.pdf'), at('no.pdf'))).rejects.toThrow('There is no file');
    await expect(give(folder)).rejects.toThrow('is not a file. Name the files in it.');
    for (const own of ['home/vault.db', 'link/vault.db', 'home/../home/vault.db']) {
      await expect(give(at(own)), own).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    }
    expect(call).not.toHaveBeenCalled();
  });

  it('change nothing about other commands', async () => {
    const call = vi.fn(async () => ({}));
    await carry('scroll', { tab: 't1', to: 'down' }, call);
    expect(call).toHaveBeenLastCalledWith({ tab: 't1', to: 'down' });
  });

  it('get a new folder each time, unless someone says where to put them', async () => {
    const [one] = await save([from('a.csv')]);
    const [two] = await save([from('a.csv')]);
    expect(one?.path).toMatch(/matcha-[^/]+\/a\.csv$/);
    expect(one?.path).not.toBe(two?.path);
    // Others on this computer can't look into it.
    expect((await stat(join(one?.path ?? '', '..'))).mode & 0o077).toBe(0);
    expect(one).toEqual({ name: 'a.csv', size: 5, hidden: [], path: one?.path });

    await save([from('a.csv'), from('b.csv')], at('new/deep/'));
    expect(await readdir(at('new/deep'))).toEqual(['a.csv', 'b.csv']);
    expect(await save([from('a.csv')], at('new/c.csv'))).toMatchObject([{ path: at('new/c.csv') }]);
  });

  it('never go over one that is there already', async () => {
    await writeFile(at('new/old.csv'), 'mine');
    const saved = await save([from('old.csv'), from('old.csv')], at('new'));
    expect(saved.map(({ path }) => path)).toEqual([at('new/old-2.csv'), at('new/old-3.csv')]);
    expect(saved.map(({ taken }) => taken)).toEqual(['old.csv', 'old.csv']);
    expect(await readFile(at('new/old.csv'), 'utf8')).toBe('mine');
    const call = vi.fn(async () => ({ files: [] }));
    await expect(carry('download', { to: at('new/old.csv') }, call)).rejects.toThrow('already');
    expect(call).not.toHaveBeenCalled();
  });

  // Nothing is locked for whoever may do everything.
  it.skipIf(process.getuid?.() === 0)('are only asked for when they have a place', async () => {
    await mkdir(at('locked'), { mode: 0o500 });
    const call = vi.fn(async () => ({ files: [] }));
    const work = carry('download', { to: at('locked/in/here/') }, call);
    await expect(work).rejects.toThrow('Nothing can be saved in');
    expect(call).not.toHaveBeenCalled();
    await chmod(at('locked'), 0o700);
  });

  it('leave nothing behind when there are none', async () => {
    const before = await readdir(tmpdir());
    expect(await save([])).toEqual([]);
    expect(await readdir(tmpdir())).toEqual(before);
  });
});

describe('safeName', () => {
  it('keeps what people call their files', () => {
    for (const name of ['report.csv', 'Invoice (May) 2026.pdf', 'Übersicht_3+4.xlsx', '報告.txt']) {
      expect(safeName(name)).toBe(name);
    }
  });

  it.each([
    ['../../.bashrc', 'bashrc'],
    ['C:\\Users\\me\\a.txt', 'a.txt'],
    ['.env', 'env'],
    ['-rf', 'rf'],
    ['', 'file'],
    ['...', 'file'],
    ['a\u202efdp.exe', 'afdp.exe'],
    ['a$(rm -rf x)`b`;"c\'&|.txt', 'a_(rm -rf x)_b_c_.txt'],
    ['two\nlines.txt', 'twolines.txt'],
    ['CLAUDE.md', 'from-the-web-CLAUDE.md'],
    ['agents.override.md', 'from-the-web-agents.override.md'],
  ])('makes %j into %j', (name, safe) => {
    expect(safeName(name)).toBe(safe);
  });

  it('keeps the end of a long one, because that says what it is', () => {
    const name = safeName(`${'報告'.repeat(200)}.xlsx`);
    expect(name).toMatch(/^報.*\.xlsx$/);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(200);
    expect(Buffer.byteLength(safeName(`a.${'b'.repeat(400)}`))).toBeLessThanOrEqual(200);
  });
});

it('knows which commands need the disk', () => {
  for (const words of [
    ['upload', 't1'],
    ['download', 't1'],
    ['--env', 'x', 'screenshot', 't1'],
  ]) {
    expect(needsDisk(words), words.join(' ')).toBe(true);
  }
  expect(needsDisk(['do', 't1', 'file:Resume=cv.pdf'])).toBe(true);
  expect(needsDisk(['do', 't1', 'Name=Ada', 'see:file'])).toBe(false);
  expect(needsDisk(['look', 't1'])).toBe(false);
});
