import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  constants,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { linesOfCsv, rowsOf } from '@matcha/core';
import {
  commandIn,
  type ForPage,
  type FromPage,
  MAIN,
  MatchaError,
  MOST_BYTES,
  type OperationName,
  type OutputOf,
  typed,
} from '@matcha/protocol';
import { lostIn, partsOf, withKeys } from './env-file.ts';
import { home } from './places.js';
import { UsageError } from './words.ts';

/**
 * A file that is on the disk now. Another one had the name `taken`, so it got a number. Without a path it is
 * not on the disk, but in the answer.
 */
export type Saved = Omit<FromPage, 'data'> & { path?: string; taken?: string };

/** What there is to say about keys that are in a file now. Not the keys. */
export interface Written {
  file: string;
  written: string[];
  notices: string[];
}

export const FILE_STEP = /^file:[^=]*=(.+)$/s;
/** The most that anything takes. */
const ALL = 2_000_000;
/** Of a name, in bytes. Systems take a little more, and some room is for a number. */
const LONGEST_NAME = 200;

/**
 * Could these words need a file? Then only the process that they were typed in can carry them out.
 * It may read and write less than Matcha itself, and nobody should get around that this way.
 */
export const needsDisk = (words: string[]): boolean =>
  words.some(
    (word) => /^(upload|download|screenshot|secret\.write)$/.test(word) || FILE_STEP.test(word),
  ) ||
  (words.includes('secret') && words.includes('write')) ||
  (words.some((word) => word === 'run' || word === 'do') &&
    words.some((word) => /^--to(=|$)/.test(word)));

/** Swaps names for files on the way in, and files for places on the disk on the way out. */
export async function carry<T extends object>(
  name: OperationName,
  input: Record<string, unknown>,
  call: (input: Record<string, unknown>) => Promise<T>,
): Promise<T> {
  if (name === 'upload') return call({ ...input, files: await read(input.files as string[]) });
  if (name === 'do') {
    if (input.to !== undefined && input.each === undefined) {
      throw new UsageError('--to is for a table. Give it with --each rows.csv');
    }
    const steps = (input.steps ?? []) as string[];
    const files = await read(steps.flatMap((step) => FILE_STEP.exec(step)?.[1] ?? []));
    const all = { ...input, files };
    return input.to === undefined ? call(all) : ((await saveRows(all, call as never)) as never);
  }
  if (name === 'secret.write') return (await writeKeys(input as never, call as never)) as never;
  if (name === 'run' && input.to !== undefined)
    return (await saveRows(input, call as never)) as never;
  if (name !== 'download' && name !== 'screenshot') return call(input);
  // Before anything is asked for: some sites give a file only once.
  const { to, ...asked } = input;
  const save = await placeFor(to as string | undefined);
  const output = (await call(asked)) as T & { files: FromPage[] };
  return { ...output, files: await save(output.files) };
}

/** Enough to see that the right things are in the right columns. */
const FIRST_ROWS = 3;

/** An agent that wants a table in a file would have to type all of it again. */
async function saveRows(
  { to, ...input }: Record<string, unknown>,
  call: (input: object) => Promise<OutputOf<'run'>>,
): Promise<OutputOf<'run'> & { files: Saved[] }> {
  // Before anything is sent.
  const save = await placeFor(to as string);
  const output = await call({ ...input, max: ALL });
  const rows = output.each?.rows ?? rowsOf(output);
  // Without `each` it stopped at the first one, and what went wrong is what someone has to see.
  const isStuck = !output.each && output.problems.length > 0;
  if (rows.length === 0 || isStuck) return { ...output, files: [] };
  const isJson = /\.json$/i.test(to as string);
  const text = isJson ? JSON.stringify(rows, undefined, 2) : linesOfCsv(rows).join('\n');
  const data = Buffer.from(`${text}\n`);
  const file = { name: `${input.name ?? 'rows'}.csv`, size: data.length, hidden: [] };
  const files = await save([{ ...file, data: data.toString('base64') }]).catch((error: Error) => {
    if (error instanceof MatchaError) return error.message;
    throw error;
  });
  // All of it was done. So nobody may think that it was not, and do it again.
  if (typeof files === 'string') {
    const notice = `${files} So the rows are only here. All of this was done, so don't run it again.`;
    return { ...output, notices: [...output.notices, notice], files: [] };
  }
  const each = output.each ?? { of: 1, done: 1, left_out: 0 };
  const { data: _, ...rest } = output;
  return { ...rest, each: { ...each, rows: rows.slice(0, FIRST_ROWS) }, files };
}

export const whole = (path: string) => resolve(path.replace(/^~(?=[\\/]|$)/, homedir()));

/** Is it in the folder that Matcha keeps everything in? */
async function isOwn(real: string): Promise<boolean> {
  const own = await realpath(home()).catch(home);
  return `${real}${sep}`.startsWith(`${own}${sep}`);
}

async function read(paths: string[]): Promise<ForPage[]> {
  const files: ForPage[] = [];
  let left = MOST_BYTES;
  for (const path of paths) {
    const real = await realpath(whole(path)).catch(() => {
      throw new UsageError(`There is no file ${path}.`);
    });
    if (await isOwn(real)) {
      throw new MatchaError('NOT_ALLOWED', `${path} belongs to Matcha, and goes to no page.`);
    }
    const about = await stat(real);
    if (!about.isFile()) throw new UsageError(`${path} is not a file. Name the files in it.`);
    left -= about.size;
    if (left < 0) {
      throw new UsageError(`That is too much. One command carries up to ${MOST_BYTES / 1e6} MB.`);
    }
    files.push({ name: basename(path), data: (await readFile(real)).toString('base64') });
  }
  return files;
}

/** These go to everybody who gets the code. */
const FOR_ALL = /(^|[._-])(examples?|samples?|templates?|te?mpl|tpl|dist|defaults?)([._-]|$)/i;

/** Puts keys in a .env file. They come no further than this, also not in what --json says. */
async function writeKeys(
  asked: { env?: string; file: string; keys: string[]; replace?: boolean },
  call: (input: object) => Promise<OutputOf<'secret.write'>>,
): Promise<Written> {
  const { replace = false, ...input } = asked;
  const { file } = input;
  const { real, shown } = await envFileAt(file);
  const partsNow = async () =>
    (await isThere(real)) ? partsOf(await textIn(real, file), file) : [];
  // Before the vault gives anything away.
  await partsNow();
  const { keys } = await call({ ...input, file: real });
  await inTurn(real, async () => {
    const parts = await partsNow();
    const lost = replace ? [] : lostIn(parts, keys);
    if (lost.length > 0) {
      const words = ['secret write', typed(file), ...input.keys.map(typed), '--replace'].join(' ');
      throw new MatchaError(
        'NOT_DONE',
        `${file} has another value for ${lost.join(', ')} already. Nothing was written, because nobody could get that one back. Not needed any more? Then say so with --replace.`,
        { next: commandIn(input.env ?? MAIN, words) },
      );
    }
    await swap(real, withKeys(parts, keys, file));
  }).catch((error: Error) => {
    if (error instanceof MatchaError) throw error;
    throw new MatchaError(
      'INTERNAL',
      `Could not write ${file}, so it is as it was. ${error.message}`,
    );
  });
  const notice = await seenByGit(real, shown);
  return {
    file,
    written: keys.map(({ variable }) => variable),
    notices: notice ? [notice] : [],
  };
}

/** Where a .env file really is, when keys may go in it. `shown` is what to call it. */
async function envFileAt(file: string): Promise<{ real: string; shown: string }> {
  const path = whole(file);
  const folder = await realpath(dirname(path)).catch(() => {
    throw new UsageError(`There is no folder ${dirname(path)}.`);
  });
  // Through a link, so that the file it leads to changes, and the link stays.
  const isLink = await lstat(path).then(
    (about) => about.isSymbolicLink(),
    () => false,
  );
  const real = await realpath(path).catch(async () => {
    if (!isLink) return join(folder, basename(path));
    const target = resolve(folder, await readlink(path));
    throw new UsageError(`${file} leads to ${target}, and that is not there yet. Name that one.`);
  });
  if ([path, real].some((one) => FOR_ALL.test(basename(one)))) {
    throw new UsageError(
      `${file} is an example for everybody who gets the code, so no real key goes in it. Take the file that your code reads, like .env.`,
      'help secret write',
    );
  }
  if (await isOwn(real)) {
    throw new MatchaError('NOT_ALLOWED', `${file} belongs to Matcha. Pick a file of your code.`);
  }
  if (await isThere(real)) {
    if (!(await stat(real)).isFile()) {
      throw new UsageError(
        `${file} is not a file. Name the one in it, like ${join(file, '.env')}.`,
      );
    }
    await access(real, constants.W_OK).catch(() => {
      throw new UsageError(`${file} may only be read, so nothing was written.`);
    });
  }
  return { real, shown: isLink ? real : file };
}

async function textIn(real: string, file: string): Promise<string> {
  try {
    const read = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    return read.decode(await readFile(real));
  } catch (error) {
    const why = error instanceof TypeError ? 'It is not text.' : (error as Error).message;
    throw new UsageError(`Could not read ${file}, so nothing was written. ${why}`);
  }
}

const isThere = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** All of it or nothing: with a full disk, the keys that were in there must not be gone. */
async function swap(path: string, text: string): Promise<void> {
  // Whatever has this name is from a Matcha that was stopped in the middle of this.
  const next = `${path}.matcha-unfinished`;
  await rm(next, { force: true });
  try {
    const file = await open(next, 'wx', 0o600);
    try {
      const { mode } = await stat(path).catch(() => ({ mode: 0o600 }));
      await file.writeFile(text);
      await file.chmod(mode & 0o777);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(next, path);
  } catch (error) {
    await rm(next, { force: true });
    throw error;
  }
}

/** Each of them takes a few milliseconds. */
const TURN_MS = 10_000;

/** One after the other: two at the same time would each leave out what the other one wrote. */
async function inTurn(path: string, work: () => Promise<void>): Promise<void> {
  const name = `${createHash('sha256').update(path).digest('hex').slice(0, 32)}.lock`;
  const release = await lockIn(join(home(), 'locks'), name, path).catch((error: Error) => {
    if (error instanceof MatchaError) throw error;
    // Some agents may write nowhere but in their own folder and in this one.
    return lockIn(join(tmpdir(), `matcha-${userInfo().uid}`), name, path);
  });
  try {
    await work();
  } finally {
    await release();
  }
}

async function lockIn(folder: string, name: string, path: string): Promise<() => Promise<void>> {
  const { takeLock } = await quietly(() => import('@matcha/local'));
  for (const end = Date.now() + TURN_MS; ; await sleep(10)) {
    try {
      return await takeLock(join(folder, name), `Other commands are writing ${path} right now.`);
    } catch (error) {
      if (!(error instanceof MatchaError) || Date.now() > end) throw error;
    }
  }
}

/** Older Nodes warn that their SQLite is new. That is nothing for whoever typed a command. */
async function quietly<T>(work: () => Promise<T>): Promise<T> {
  const { emitWarning } = process;
  process.emitWarning = () => {};
  try {
    return await work();
  } finally {
    process.emitWarning = emitWarning;
  }
}

/** Does Git take this file along? Says nothing where there is no Git. */
async function seenByGit(real: string, file: string): Promise<string | undefined> {
  const env = { ...process.env, LC_ALL: 'C' };
  const git = (...words: string[]) =>
    new Promise<{ code: unknown; err: string }>((done) => {
      const all = ['-C', dirname(real), ...words, '--', basename(real)];
      execFile('git', all, { env, timeout: 5000 }, (error, _, err) =>
        done({ code: error ? error.code : 0, err }),
      );
    });
  if ((await git('ls-files', '--error-unmatch')).code === 0) {
    return `Git keeps ${file} already, so the next commit would have the real keys in it. Do this first: git rm --cached ${typed(file)}, and put it in .gitignore.`;
  }
  const { code, err } = await git('check-ignore', '--quiet');
  if (code === 0 || code === 'ENOENT' || /not a git repository/i.test(err)) return undefined;
  return code === 1
    ? `Git does not ignore ${file}, so a commit would have the real keys in it. Before anyone commits, put it in .gitignore.`
    : `Git did not say if it ignores ${file}. Before anyone commits, see that it is in .gitignore, or a commit could have the real keys in it.`;
}

/** Finds out where files can go, and gives back what puts them there. */
async function placeFor(to?: string): Promise<(files: FromPage[]) => Promise<Saved[]>> {
  let folder: string | undefined;
  let called: string | undefined;
  if (to !== undefined) {
    const path = whole(to);
    const there = await stat(path).catch(() => undefined);
    if (there?.isDirectory() || /[\\/]$/.test(to)) folder = path;
    else if (there) throw new UsageError(`There is a file ${to} already. Pick another name.`);
    else [folder, called] = [dirname(path), basename(path)];
    try {
      await mkdir(folder, { recursive: true });
      await access(folder, constants.W_OK);
    } catch (error) {
      throw new UsageError(`Nothing can be saved in ${folder}. ${(error as Error).message}`);
    }
  }
  return async (files) => {
    if (files.length === 0) return [];
    // A folder of its own: some programs run or obey what they find next to them.
    const place = folder ?? (await mkdtemp(join(tmpdir(), 'matcha-')));
    const saved: Saved[] = [];
    for (const { data, ...file } of files) {
      const path = join(place, called ?? safeName(file.name));
      saved.push({ ...file, ...(await write(path, Buffer.from(data, 'base64'))) });
    }
    return saved;
  };
}

/** Never over a file that is there already. */
async function write(path: string, bytes: Buffer): Promise<{ path: string; taken?: string }> {
  const { dir, base, name, ext } = parse(path);
  for (let count = 1; ; count++) {
    const free = count === 1 ? path : join(dir, `${name}-${count}${ext}`);
    try {
      await writeFile(free, bytes, { flag: 'wx' });
      return { path: free, ...(count > 1 && { taken: base }) };
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      if (code !== 'EEXIST') throw new MatchaError('INTERNAL', `Could not save it. ${message}`);
    }
  }
}

/** What agents take for orders when they find it in a folder. */
const ORDERS = /^(agents|claude|gemini|skill|copilot-instructions)\b.*\.md$/i;

/**
 * A website chose this name, and an agent will put it in a command. So nothing stays in it that
 * means more than a letter: no folders, no hidden files, and nothing that a shell carries out.
 */
export function safeName(name: string): string {
  const last = name.normalize('NFC').split(/[\\/]/).at(-1) ?? '';
  const plain = last
    .replaceAll(/[\p{Cc}\p{Cf}]/gu, '')
    .replaceAll(/[^\p{L}\p{M}\p{N} ._()+,=@%-]+/gu, '_')
    .replaceAll(/\s+/g, ' ')
    .replace(/^[\s.-]+|[\s.]+$/g, '');
  let { name: stem, ext } = parse(plain || 'file');
  while (Buffer.byteLength(stem + ext) > LONGEST_NAME) {
    if (stem.length > 1) stem = stem.slice(0, -1);
    else ext = ext.slice(0, -1);
  }
  return ORDERS.test(stem + ext) ? `from-the-web-${stem}${ext}` : stem + ext;
}
