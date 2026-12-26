import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';
import {
  type ForPage,
  type FromPage,
  MatchaError,
  MOST_BYTES,
  type OperationName,
} from '@matcha/protocol';
import { home } from './places.js';
import { UsageError } from './words.ts';

/** A file that is on the disk now. Another one had the name `taken`, so it got a number. */
export type Saved = Omit<FromPage, 'data'> & { path: string; taken?: string };

const FILE_STEP = /^file:[^=]*=(.+)$/s;
/** Of a name, in bytes. Systems take a little more, and some room is for a number. */
const LONGEST_NAME = 200;

/**
 * Could these words need a file? Then only the process that they were typed in can carry them out.
 * It may read and write less than Matcha itself, and nobody should get around that this way.
 */
export const needsDisk = (words: string[]): boolean =>
  words.some((word) => /^(upload|download|screenshot)$/.test(word) || FILE_STEP.test(word));

/** Swaps names for files on the way in, and files for places on the disk on the way out. */
export async function carry<T extends object>(
  name: OperationName,
  input: Record<string, unknown>,
  call: (input: Record<string, unknown>) => Promise<T>,
): Promise<T> {
  if (name === 'upload') return call({ ...input, files: await read(input.files as string[]) });
  if (name === 'do') {
    const paths = (input.steps as string[]).flatMap((step) => FILE_STEP.exec(step)?.[1] ?? []);
    return call({ ...input, files: await read(paths) });
  }
  if (name !== 'download' && name !== 'screenshot') return call(input);
  // Before anything is asked for: some sites give a file only once.
  const { to, ...asked } = input;
  const save = await placeFor(to as string | undefined);
  const output = (await call(asked)) as T & { files: FromPage[] };
  return { ...output, files: await save(output.files) };
}

const whole = (path: string) => resolve(path.replace(/^~(?=[\\/]|$)/, homedir()));

async function read(paths: string[]): Promise<ForPage[]> {
  const own = await realpath(home()).catch(home);
  const files: ForPage[] = [];
  let left = MOST_BYTES;
  for (const path of paths) {
    const real = await realpath(whole(path)).catch(() => {
      throw new UsageError(`There is no file ${path}.`);
    });
    if (`${real}${sep}`.startsWith(`${own}${sep}`)) {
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
    await mkdir(folder, { recursive: true }).catch((error: Error) => {
      throw new UsageError(`Nothing can be saved in ${folder}. ${error.message}`);
    });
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
async function write(path: string, bytes: Buffer): Promise<Pick<Saved, 'path' | 'taken'>> {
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
