#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from '@matcha/client';
import { MAIN, MatchaError } from '@matcha/protocol';
import { exec } from './exec.ts';
import { print, printError } from './print.ts';
import { reach } from './reach.ts';
import { setup, setupHelp } from './setup.ts';
import { findCommand, groupOf, helpFor, helpForAll, readWords, UsageError } from './words.ts';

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

function readText(file?: string): string {
  try {
    return readFileSync(file ?? 0, 'utf8');
  } catch (error) {
    throw new UsageError(`Could not read ${file ?? 'standard input'}: ${(error as Error).message}`);
  }
}

let wantsJson = false;

async function main(words: string[]): Promise<void> {
  const [first = 'help', ...rest] = words;
  if (first === 'help' || first === '--help') return console.log(help(rest));
  if (first === 'exec' && rest[0] !== '--help') {
    process.exitCode = await exec(rest);
    return;
  }
  if (rest.includes('--help')) return console.log(help(words.filter((word) => word !== '--help')));
  if (first === 'docs') return console.log(docs(rest[0]));
  if (Object.hasOwn(setup, first)) return setup[first]?.(rest);

  const end = words.indexOf('--');
  const json = words.indexOf('--json');
  wantsJson = json >= 0 && (end < 0 || json < end);
  const command = findCommand(wantsJson ? words.filter((_, at) => at !== json) : words);
  const input = readWords(command.name, command.rest, readText);
  if (process.env.MATCHA_ENV && !['env.new', 'env.delete'].includes(command.name)) {
    input.env ??= process.env.MATCHA_ENV;
  }
  if (command.name === 'exec') throw new UsageError('Type it as: matcha exec -- <program>');
  const output = await connect(await reach()).call(command.name, input as never);
  const { env = MAIN } = input as { env?: string };
  console.log(wantsJson ? JSON.stringify(output) : print(command.name, output, env));
  // Scripts look at this: 0 has to mean that it is really so.
  const parts = 'pages' in output ? output.pages : [output];
  if (parts.some((part) => 'problems' in part && part.problems.length > 0)) process.exitCode = 1;
}

// "matcha look t1 | head" closes the pipe early. That is not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
});

main(process.argv.slice(2)).catch((error: unknown) => {
  if (!(error instanceof MatchaError)) console.error(error);
  else if (!wantsJson) console.error(printError(error));
  else {
    const { code, message, next } = error;
    console.error(JSON.stringify({ error: { code, message, next } }));
  }
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
