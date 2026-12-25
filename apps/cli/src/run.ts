import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MatchaClient } from '@matcha/client';
import { MAIN, MatchaError } from '@matcha/protocol';
import { print, printError } from './print.ts';
import { setup, setupHelp } from './setup.ts';
import { findCommand, groupOf, helpFor, helpForAll, readWords, UsageError } from './words.ts';

/** What a command says, and the code it ends with. */
export interface Said {
  out?: string;
  err?: string;
  code: number;
}

export interface Around {
  /** The environment to use when the words name none. */
  env?: string | undefined;
  /** Reads a file, or standard input when no file is named. Leave out where there are none. */
  read?: (file?: string) => string;
  call: MatchaClient['call'];
}

const docsHelp = `matcha docs [<part>]

The guide. Or one part of it: matcha docs environments`;

/** The guide, or one part of it: "matcha docs environments". */
function docs(part?: string): string {
  const guide = readFileSync(join(import.meta.dirname, '../guide.md'), 'utf8').trim();
  if (!part) return guide;
  const found = guide
    .split(/^(?=## )/m)
    .find((text) => text.toLowerCase().startsWith(`## ${part.toLowerCase()}`));
  if (found) return found.trim();
  throw new UsageError(`The guide has no part called ${part}.`, 'docs');
}

function help(words: string[]): string {
  if (words.length === 0) return helpForAll();
  const [one = ''] = words;
  if (Object.hasOwn(setup, one)) return setupHelp;
  if (one === 'docs') return docsHelp;
  if (/^<?url>?$/.test(one)) return helpFor('at');
  const group = words.length === 1 ? groupOf(one) : [];
  return group.length > 0 ? group.map(helpFor).join('\n\n') : helpFor(findCommand(words).name);
}

/** The words need the terminal they were typed in. */
class NotHere extends Error {}
const notHere = () => {
  throw new NotHere();
};

/** Carries out what someone typed. Undefined when that can only be done in their own terminal. */
export async function run(words: string[], around: Around): Promise<Said | undefined> {
  const [first = 'help', ...rest] = words;
  const end = words.indexOf('--');
  const json = words.indexOf('--json');
  const wantsJson = json >= 0 && (end < 0 || json < end);
  try {
    if (first === 'help' || first === '--help') return { out: help(rest), code: 0 };
    // What comes after "exec" belongs to another program.
    if (first === 'exec' && rest[0] !== '--help') return undefined;
    if (rest.includes('--help')) {
      return { out: help(words.filter((word) => word !== '--help')), code: 0 };
    }
    if (first === 'docs') return { out: docs(rest[0]), code: 0 };
    if (Object.hasOwn(setup, first)) return undefined;

    const { env, call } = around;
    const read = around.read ?? notHere;
    const command = findCommand(wantsJson ? words.filter((_, at) => at !== json) : words);
    if (command.name === 'exec') return undefined;
    const input = readWords(command.name, command.rest, read);
    if (env && !['env.new', 'env.delete'].includes(command.name)) input.env ??= env;
    const output = await call(command.name, input as never);
    // Scripts look at the code. 0 has to mean that it is really so, or that the answer is there.
    const parts = 'pages' in output ? output.pages : [output];
    const isShort = parts.some(
      (part) =>
        'problems' in part && part.problems.some((one) => !('shown' in one && one.shown === true)),
    );
    return {
      out: wantsJson
        ? JSON.stringify(output)
        : print(command.name, output, (input as { env?: string }).env ?? MAIN),
      code: isShort ? 1 : 0,
    };
  } catch (error) {
    if (error instanceof NotHere) return undefined;
    return failed(error, wantsJson);
  }
}

export function failed(error: unknown, wantsJson = false): Said {
  if (!(error instanceof MatchaError)) throw error;
  const { code, message, next } = error;
  return {
    err: wantsJson ? JSON.stringify({ error: { code, message, next } }) : printError(error),
    code: error instanceof UsageError ? 2 : 1,
  };
}
