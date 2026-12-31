import { execFileSync } from 'node:child_process';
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
import { carryIn } from '../src/plug.ts';
import { run } from '../src/run.ts';

const from = (name: string, text = 'hello'): FromPage => ({
  name,
  data: btoa(text),
  size: text.length,
  hidden: [],
});

describe('files for an agent without a terminal', () => {
  let root: string;
  const at = (name: string) => join(root, name);
  const refused = { code: 'NOT_ALLOWED' };

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'matcha-plug-')));
    vi.stubEnv('MATCHA_HOME', at('home'));
    vi.stubEnv('TMPDIR', at('tmp'));
    for (const name of ['home', 'tmp', 'work', 'work/.git', 'worktree']) await mkdir(at(name));
    for (const name of ['mine.txt', 'work/cv.pdf', 'worktree/b.txt'])
      await writeFile(at(name), 'x');
    await symlink(at('mine.txt'), at('work/link.txt'));
    await symlink(root, at('work/up'));
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });
  /** Says if Matcha was asked at all, because after that it is too late. */
  const tried = (folder?: string) => {
    const call = vi.fn(async () => ({ files: [from('a.txt')], keys: [] }));
    const use = carryIn(folder);
    return { call, use: (name: 'do', input: object) => use(name, { ...input }, call) };
  };

  it('gives only what is in the folder', async () => {
    const { call, use } = tried(at('work'));
    await use('upload' as 'do', { files: [at('work/cv.pdf')] });
    await use('do', { steps: [`file:CV=${at('work/cv.pdf')}`, 'Send'] });
    expect(call).toHaveBeenCalledTimes(2);
    for (const path of ['mine.txt', 'work/../mine.txt', 'work/link.txt', 'work/up/mine.txt']) {
      await expect(use('upload' as 'do', { files: [at(path)] })).rejects.toMatchObject(refused);
      await expect(use('do', { steps: [`file:CV=${at(path)}`] })).rejects.toMatchObject(refused);
    }
    // Its name only begins the same.
    const beside = use('upload' as 'do', { files: [at('worktree/b.txt')] });
    await expect(beside).rejects.toMatchObject(refused);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('saves only in there, and where people see it', async () => {
    const { call, use } = tried(at('work'));
    await use('download' as 'do', { tab: 't1', to: `${at('work/new/deep')}/` });
    expect(await readdir(at('work/new/deep'))).toEqual(['a.txt']);
    const others = ['x.txt', 'work/up/x.txt', 'work/.git/hooks/x', 'work/.envrc', 'work/up/new/x'];
    for (const to of others) {
      const wanted = use('download' as 'do', { tab: 't1', to: at(to) });
      await expect(wanted, to).rejects.toMatchObject(refused);
    }
    const keys = use('secret.write' as 'do', { file: at('.env'), keys: ['A=b'] });
    await expect(keys).rejects.toMatchObject(refused);
    expect(call).toHaveBeenCalledTimes(1);
    await use('secret.write' as 'do', { file: at('work/.env'), keys: [] });
  });

  it('can give what it saved itself, also without a folder', async () => {
    const { use } = tried();
    const { files } = await use('download' as 'do', { tab: 't1' });
    const [{ path = '' } = {}] = files as unknown as Saved[];
    await use('upload' as 'do', { files: [path] });
    const other = use('upload' as 'do', { files: [at('work/cv.pdf')] });
    await expect(other).rejects.toThrow('matcha mcp --folder');
  });
});

describe('files on the disk', () => {
  let folder: string;
  const at = (name: string) => join(folder, name);
  const save = async (files: FromPage[], to?: string) => {
    const output = await carry('download', { tab: 't1', to }, async () => ({ files }));
    return output.files as unknown as Saved[];
  };

  it('saves the table that a shortcut gives, and shows only how it begins', async () => {
    const rows = [7, 8, 9, 10].map((n) => ({ n: `${n}`, title: n === 7 ? 'Tea, "green"' : null }));
    const each = { of: 4, done: 4, rows, left_out: 0 };
    const call = vi.fn(async (_: object) => ({ each, seen: [], notices: [] }));
    const to = at('tables/out.csv');
    const use = (where: string) => carry('run', { tab: 'a.test', name: 'see', to: where }, call);
    const { files, each: shown } = (await use(to)) as unknown as {
      files: Saved[];
      each: typeof each;
    };
    expect(files).toMatchObject([{ path: to }]);
    expect(await readFile(to, 'utf8')).toBe('n,title\n7,"Tea, ""green"""\n8,\n9,\n10,\n');
    expect(shown).toMatchObject({ of: 4, done: 4, rows: rows.slice(0, 3) });
    // All rows are asked for, and nobody here knows a "to".
    expect(call.mock.calls[0]?.[0]).toEqual({ tab: 'a.test', name: 'see', max: 2_000_000 });
    await use(at('tables/out.json'));
    expect(JSON.parse(await readFile(at('tables/out.json'), 'utf8'))).toEqual(rows);
    // It is said before anything is sent.
    await expect(use(to)).rejects.toThrow('already');
    expect(call).toHaveBeenCalledTimes(2);
    expect(needsDisk(['run', 'a.test', 'see', '--to=x.csv'])).toBe(true);
    expect(needsDisk(['run', 'a.test', 'see', 'to=x'])).toBe(false);
  });

  it('never loses what was done, also when the table can not be saved', async () => {
    const rows = [{ n: '7' }, { n: '8' }];
    const output = {
      each: { of: 2, done: 2, rows, left_out: 0 },
      seen: [],
      notices: [],
      problems: [],
    };
    await mkdir(at('full'));
    const run = (to: string, call: () => Promise<object>) =>
      carry('run', { tab: 'a.test', name: 'see', to }, call);
    // The folder is gone when it is done. A full disk is the same to it.
    const kept = await run(at('full/out.csv'), async () => {
      await rm(at('full'), { recursive: true });
      return output;
    });
    expect(kept).toMatchObject({ each: { rows }, files: [] });
    expect((kept as unknown as typeof output).notices).toEqual([
      expect.stringMatching(
        /^Could not save it\. ENOENT.* All of this was done, so don't run it again\.$/,
      ),
    ]);
    // Nobody may write in there, and it says so before anything is sent.
    await mkdir(at('closed'), { mode: 0o500 });
    const call = vi.fn(async () => output);
    await expect(run(at('closed/out.csv'), call)).rejects.toThrow('Nothing can be saved in');
    expect(call).not.toHaveBeenCalled();
  });

  it('does not call it done when it stopped at the first row', async () => {
    const problems = [{ name: 'Close', problem: 'The site answered 422.' }];
    const data = [{ url: '', values: { id: '1' }, left_out: 0 }];
    const stuck = { problems, data, seen: [], notices: [] };
    const to = at('stuck.csv');
    const call = async () => stuck;
    const said = await carry('run', { tab: 'a.test', name: 'close', to }, call);
    expect(said).toEqual({ ...stuck, files: [] });
    await expect(readFile(to)).rejects.toThrow('ENOENT');
  });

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

describe('keys in a file', () => {
  const real = 'wJ7rXUtnFEMI/K7MDENG+bPxRfiCY';
  let folder: string;
  const at = (name: string) => join(folder, name);
  const text = (name: string) => readFile(at(name), 'utf8');
  /** Answers like Matcha does. */
  const given = () =>
    vi.fn(async (_: string, { keys }: { keys: string[] }) => ({
      keys: keys.map((one) => {
        const [variable = '', secret = ''] = one.split('=');
        return { variable, secret, value: real };
      }),
    }));
  const say = (words: string[], call = given()) =>
    run(['secret', 'write', ...words], { carry, call: call as never });
  const git = (...words: string[]) => execFileSync('git', ['-C', at('shop'), ...words]);

  beforeAll(async () => {
    folder = await realpath(await mkdtemp(join(tmpdir(), 'matcha-keys-')));
    vi.stubEnv('MATCHA_HOME', at('home'));
    for (const name of ['home', 'shop', 'plain']) await mkdir(at(name));
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
  });

  it('get there, and nobody hears them', async () => {
    const call = given();
    const file = at('plain/.env');
    const said = await say([file, 'KEY=aws-secret', 'ID=aws-id'], call);
    expect(said).toEqual({ code: 0, out: expect.stringContaining(`Wrote KEY and ID to ${file}.`) });
    expect(await text('plain/.env')).toBe(`KEY=${real}\nID=${real}\n`);
    expect(call).toHaveBeenCalledWith('secret.write', {
      ...{ file, keys: ['KEY=aws-secret', 'ID=aws-id'] },
    });
    // Nobody else on this computer can read it.
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const json = await say([file, 'KEY=aws-secret', '--json']);
    expect(JSON.parse(json?.out ?? '')).toEqual({ file, written: ['KEY'], notices: [] });
    for (const one of [said, json]) expect(JSON.stringify(one)).not.toContain(real);
    expect(await readdir(at('plain'))).toEqual(['.env']);
  });

  it('stay with the command line when a server reads the words', async () => {
    const call = given();
    const line = [at('plain/.env'), 'KEY=aws-secret'];
    for (const words of [
      ['secret', 'write', ...line],
      ['secret.write', ...line],
      ['secret', '--json', 'write', ...line],
      ['--json', 'secret', 'write', ...line],
    ]) {
      expect(await run(words, { call: call as never }), words.join(' ')).toBeUndefined();
      const input = words.join(' ');
      expect(await run(['all'], { input, call: call as never }), input).toBeUndefined();
    }
    expect(call).not.toHaveBeenCalled();
  });

  it('come together with others in "all", and still nobody hears them', async () => {
    const input = `secret write ${at('plain/.env')} KEY=aws-secret --json`;
    const said = await run(['all'], { input, carry, call: given() as never });
    expect(said?.out).toContain('1 of 1 done');
    expect(JSON.stringify(said)).not.toContain(real);
  });

  it('all get there when many come at the same time', async () => {
    const file = at('plain/.env.many');
    const names = Array.from({ length: 12 }, (_, index) => `KEY_${index}`);
    const lines = names.map((name) => `secret write ${file} ${name}=aws-secret`);
    const said = await run(['all'], { input: lines.join('\n'), carry, call: given() as never });
    expect(said?.out).toContain('12 of 12 done');
    const written = (await text('plain/.env.many')).trim().split('\n').sort();
    expect(written).toEqual(names.map((name) => `${name}=${real}`).sort());
    // What a crash left behind goes away with the next one. What someone else made stays.
    await writeFile(`${file}.matcha-unfinished`, `KEY_0=${real}`);
    await writeFile(`${file}.matcha`, 'mine');
    expect(await say([file, 'KEY_0=aws-secret'])).toMatchObject({ code: 0 });
    const now = await readdir(at('plain'));
    expect(now.filter((name) => name.startsWith('.env.many'))).toEqual([
      '.env.many',
      '.env.many.matcha',
    ]);
  });

  it('never go over another value, unless someone says so', async () => {
    await writeFile(at('plain/.env.old'), 'A=1\nKEY=mine\n', { mode: 0o640 });
    await chmod(at('plain/.env.old'), 0o640);
    const words = [at('plain/.env.old'), 'KEY=aws-secret', 'NEW=aws-id'];
    const said = await say([...words, '--env', 'job']);
    expect(said).toMatchObject({ code: 1, err: expect.stringContaining('another value for KEY') });
    expect(said?.err).toContain(`matcha secret write ${words.join(' ')} --replace --env job`);
    expect(said?.err).not.toContain('mine');
    expect(await text('plain/.env.old')).toBe('A=1\nKEY=mine\n');
    const call = given();
    expect(await say([...words, '--replace'], call)).toMatchObject({ code: 0 });
    expect(call.mock.calls[0]?.[1]).not.toHaveProperty('replace');
    expect(await text('plain/.env.old')).toBe(`A=1\nKEY=${real}\nNEW=${real}\n`);
    // Who may read it is up to whoever made it.
    expect((await stat(at('plain/.env.old'))).mode & 0o777).toBe(0o640);
    // The same once more changes nothing, and is no reason to ask.
    expect(await say(words)).toMatchObject({ code: 0 });
  });

  it('are not asked for when they have no good place', async () => {
    const call = given();
    await writeFile(at('plain/package.json'), '{ "name": "shop" }');
    await writeFile(at('plain/picture.env'), Buffer.from([0xff, 0xd8, 0xff]));
    await symlink(at('home'), at('plain/link'));
    await writeFile(at('plain/.env.example'), 'KEY=\n');
    await symlink('.env.example', at('plain/to-example'));
    await symlink('later/.env', at('plain/to-nothing'));
    for (const [file, why] of [
      ['plain/package.json', 'is not a .env file: line 1'],
      ['plain/picture.env', 'It is not text.'],
      ['plain/.env.example', 'is an example for everybody'],
      ['plain/env_sample', 'is an example for everybody'],
      ['plain/.env.tmpl', 'is an example for everybody'],
      ['plain/to-example', 'is an example for everybody'],
      ['plain/to-nothing', `leads to ${at('plain/later/.env')}, and that is not there yet`],
      ['nowhere/.env', 'There is no folder'],
      ['plain', 'is not a file. Name the one in it'],
      ['home/.env', 'belongs to Matcha'],
      ['plain/link/.env', 'belongs to Matcha'],
    ] as const) {
      const said = await say([at(file), 'KEY=aws-secret'], call);
      expect(said?.err, file).toContain(why);
      expect(said?.code, file).toBeGreaterThan(0);
    }
    expect(call).not.toHaveBeenCalled();
    expect(await text('plain/package.json')).toBe('{ "name": "shop" }');
    expect(await readdir(at('home'))).not.toContain('.env');
  });

  it('go where a link leads, and leave the link', async () => {
    await symlink(at('plain/.env.shared'), at('shop/linked.env'));
    await writeFile(at('plain/.env.shared'), 'A=1\n');
    await say([at('shop/linked.env'), 'KEY=aws-secret']);
    expect(await text('plain/.env.shared')).toBe(`A=1\nKEY=${real}\n`);
    expect((await readdir(at('shop'), { withFileTypes: true }))[0]?.isSymbolicLink()).toBe(true);
    await rm(at('shop/linked.env'));
  });

  // Nothing is locked for whoever may do everything.
  it.skipIf(process.getuid?.() === 0)('leave the file as it was when it fails', async () => {
    await mkdir(at('locked'));
    await writeFile(at('locked/.env'), 'A=1\n');
    await chmod(at('locked'), 0o500);
    const said = await say([at('locked/.env'), 'KEY=aws-secret']);
    await chmod(at('locked'), 0o700);
    expect(said).toMatchObject({ code: 1, err: expect.stringContaining('so it is as it was') });
    expect(said?.err).not.toContain(real);
    expect(await text('locked/.env')).toBe('A=1\n');
    expect(await readdir(at('locked'))).toEqual(['.env']);
    // Someone said that nobody changes this one.
    await chmod(at('locked/.env'), 0o400);
    expect((await say([at('locked/.env'), 'KEY=aws-secret']))?.err).toContain('may only be read');
  });

  it('come with a warning when Git takes the file along', async () => {
    const file = at('shop/.env');
    const words = [file, 'KEY=aws-secret'];
    // Git can be set up to ignore .env everywhere, or to trust every folder.
    for (const whose of ['SYSTEM', 'GLOBAL']) vi.stubEnv(`GIT_CONFIG_${whose}`, '/dev/null');
    git('init', '--quiet');
    expect((await say(words))?.out).toContain(`! Git does not ignore ${file}`);
    git('add', '.env');
    expect((await say(words))?.out).toContain(`git rm --cached ${file}`);
    git('rm', '--quiet', '--cached', '.env');
    await writeFile(at('shop/.gitignore'), '.env\n');
    expect((await say(words))?.out).not.toContain('Git');
    // Git knows the file that a link leads to, and not the link.
    await writeFile(at('shop/real.env'), '');
    await symlink('real.env', at('shop/link.env'));
    const linked = await say([at('shop/link.env'), 'KEY=aws-secret']);
    expect(linked?.out).toContain(`Git does not ignore ${at('shop/real.env')}`);
    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1');
    expect((await say(words))?.out).toContain('Git did not say if it ignores');
    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', undefined);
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
