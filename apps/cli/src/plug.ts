import { once } from 'node:events';
import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, parse, relative, sep } from 'node:path';
import { connect, type MatchaClient } from '@matcha/client';
import { MatchaError } from '@matcha/protocol';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { carry, FILE_STEP, whole } from './files.ts';
import { mcpServer } from './mcp.ts';
import { version } from './places.js';
import { browserFor, reach, running } from './reach.ts';
import { shortcutsHere } from './run.ts';
import { UsageError } from './words.ts';

/** Programs cut what a server says about itself, and that is not only the shortcuts. */
const MOST_KNOWN = 2500;

/** "matcha mcp": for an agent on this machine that takes tools. Goes on until its program ends. */
export async function plug(given?: string): Promise<void> {
  const folder = await folderFor(given);
  // Then a name like cv.pdf means the one in there.
  if (folder) process.chdir(folder);
  const call: MatchaClient['call'] = async (name, request) =>
    connect({ ...(await reach(browserFor(name, request))), version }).call(name, request);
  // Nothing starts before the agent wants a page: most of the time, it does something else.
  const known = (await running()) ? (await shortcutsHere(call)).slice(0, MOST_KNOWN) : '';
  const env = process.env.MATCHA_ENV;
  const server = mcpServer({ version, call, env, known, carry: carryIn(folder) });
  const isOver = once(process.stdin, 'close');
  await server.connect(new StdioServerTransport());
  await isOver;
}

/**
 * The one folder that files may come from and go to. An agent without a terminal often may not read the disk, and
 * a page could talk it into giving away what is there. So a whole home folder is only used when a person says so.
 */
async function folderFor(given?: string): Promise<string | undefined> {
  if (given !== undefined) {
    const real = await realpath(whole(given)).catch(() => undefined);
    if (real && (await stat(real)).isDirectory()) return real;
    throw new UsageError(`There is no folder ${given}.`, 'help mcp');
  }
  const real = await realpath(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const isTooMuch =
    isIn(real, await realpath(homedir()).catch(homedir)) || real === parse(real).root;
  return isTooMuch ? undefined : real;
}

/** Is the second one the first, or inside of it? */
const isIn = (folder: string, path: string) =>
  `${path}${sep}`.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);

interface Asked {
  files?: string[];
  steps?: string[];
  to?: string;
  file?: string;
}

/** Like on the command line, but only with files in that folder, and with those that Matcha saved. */
export function carryIn(folder: string | undefined): typeof carry {
  const saved = new Set<string>();
  const check = async (path: string, use: 'give' | 'save' | 'keys') => {
    const real = await realOf(whole(path));
    const isHere = folder !== undefined && isIn(folder, real);
    if (use === 'give' && (isHere || saved.has(dirname(real)))) return;
    // Programs run or obey some of these, and a website wrote what would be in there.
    const isQuiet = isHere && /(^|[\\/])\./.test(relative(folder, real));
    if (use === 'save' && isQuiet) {
      throw new MatchaError('NOT_ALLOWED', `${path} is hidden. Save it where people see it.`);
    }
    if (use !== 'give' && isHere) return;
    throw new MatchaError(
      'NOT_ALLOWED',
      folder
        ? `${path} is not in ${folder}, and Matcha uses no other folder here.`
        : 'Matcha was not told which folder it may use here. A person can say it where they plugged it in: matcha mcp --folder <path>.',
    );
  };
  return async (name, asked, call) => {
    const { files = [], steps = [], to, file } = asked as Asked;
    if (name === 'upload') for (const path of files) await check(path, 'give');
    if (name === 'do') {
      for (const step of steps) {
        const path = FILE_STEP.exec(step)?.[1];
        if (path) await check(path, 'give');
      }
    }
    if (name === 'secret.write' && file !== undefined) await check(file, 'keys');
    if (to !== undefined) await check(to, 'save');
    const output = await carry(name, asked, call);
    if (name === 'download' || name === 'screenshot') {
      for (const { path } of (output as unknown as { files: { path: string }[] }).files) {
        saved.add(dirname(await realpath(path)));
      }
    }
    return output;
  };
}

/** Where a path leads to, also when the end of it is not there yet. */
async function realOf(path: string): Promise<string> {
  const real = await realpath(path).catch(() => undefined);
  if (real || dirname(path) === path) return real ?? path;
  return join(await realOf(dirname(path)), basename(path));
}
