import { isAddress, MatchaError, type OperationName, operations } from '@matcha/protocol';
import { z } from 'zod';

/** What a flag takes, from the command list. */
interface Field {
  type?: string;
  description?: string;
  default?: unknown;
  enum?: string[];
  items?: { type?: string };
}

/** A mistake in how the command was typed, rather than in what it asked for. */
export class UsageError extends MatchaError {
  constructor(message: string, next?: string) {
    super('BAD_INPUT', message, { next });
  }
}

const names = Object.keys(operations) as OperationName[];
export const typed = (name: OperationName) => name.replace('.', ' ');

/** The commands that start with a word: "env" gives env.new, env.show and so on. */
export const groupOf = (word: string): OperationName[] =>
  names.filter((name) => name === word || name.startsWith(`${word}.`));

/** Finds the command: "secret new github" -> secret.new, and the words that are left. */
export function findCommand(words: string[]): { name: OperationName; rest: string[] } {
  const two = words.slice(0, 2).join('.');
  if (names.includes(two as OperationName)) {
    return { name: two as OperationName, rest: words.slice(2) };
  }
  const [one = '', ...rest] = words;
  if (names.includes(one as OperationName)) return { name: one as OperationName, rest };
  if (isAddress(one)) return atAddress(words);
  const close = groupOf(one).map(typed);
  if (close.length > 0) {
    throw new UsageError(`"${one}" needs one more word: ${close.join(', ')}.`, `help ${one}`);
  }
  throw new UsageError(`There is no command "${one}".`, 'help');
}

/** An address alone is a command too. With a flag of "open", it means that one. */
function atAddress(words: string[]): { name: OperationName; rest: string[] } {
  const [, next = ''] = words;
  // Many pages, and only the lines about something: that is what "read" does.
  if (isMany(words)) {
    return { name: 'read', rest: words.map((word) => word.replace(/^--find(?==|$)/, '--names')) };
  }
  return { name: /^--(?:find(?:=|$)|actions$)/.test(next) ? 'open' : 'at', rest: words };
}

/** Before a "=", because price=4.50 is not an address. */
const isPlace = (word = '') => isAddress(word.split('=')[0] ?? '');
const CHOICES = /\{([^{}]*,[^{}]*)\}/;
const isMany = ([one = '', two]: string[]) => isPlace(two) || CHOICES.test(one);

/** "shop.com/{tea,mugs}" is two addresses. Most shells do this themselves, but not in quotes. */
function spread(word: string): string[] {
  const found = CHOICES.exec(word);
  if (!found) return [word];
  const [all, choices = ''] = found;
  const [before, after] = [word.slice(0, found.index), word.slice(found.index + all.length)];
  return choices.split(',').flatMap((choice) => spread(before + choice + after));
}

const to: Field = {
  type: 'string',
  description: 'Where to save it: a folder, or a name for the file. Usually a new folder',
};
const toTable: Field = {
  type: 'string',
  description:
    'Save the table that comes back in a new file, like out.csv or out.json, and show only its first rows',
};
/** What only the command line can do, because it has a disk. */
const onDisk: Partial<Record<OperationName, Record<string, Field>>> = {
  download: { to },
  screenshot: { to },
  do: { to: toTable },
  run: { to: toTable },
  'secret.write': {
    replace: {
      type: 'boolean',
      description: 'Also over another value that is in the file. Nobody can get that one back',
    },
  },
};

function fieldsOf(name: OperationName): Record<string, Field> {
  const { properties = {} } = z.toJSONSchema(operations[name].input, { io: 'input' });
  const fields = Object.entries(properties as Record<string, Field>).filter(
    // Nobody types what is in a file. They name one, in the place for that.
    ([field, { items }]) =>
      (items?.type !== 'object' && `${name} ${field}` !== 'run code') ||
      operations[name].usage.includes(field),
  );
  return { ...Object.fromEntries(fields), ...onDisk[name] };
}

/** What a flag is when nobody says it. */
export const usualOf = (name: OperationName, field: string) => fieldsOf(name)[field]?.default;

const flagOf = (field: string) => `--${field.replaceAll('_', '-')}`;

/** Reads the words into what Matcha expects. The usage line is the grammar. */
export function readWords(
  name: OperationName,
  words: string[],
  /** Reads a file, or standard input when no file is named. */
  read: (file?: string) => string,
): Record<string, unknown> {
  const usage = operations[name].usage;
  const fields = fieldsOf(name);
  const places = [...usage.matchAll(/(?<!=)<(\w+)>/g)].map(([, field]) => field ?? '');
  const optional = [...usage.matchAll(/\[<(\w+)>/g)].map(([, field]) => field ?? '');
  const input: Record<string, unknown> = {};
  const help = `help ${typed(name)}`;
  const plain: string[] = [];

  for (let at = 0; at < words.length; at++) {
    const word = words[at] ?? '';
    if (word === '--') {
      plain.push(...words.slice(at + 1));
      break;
    }
    if (!word.startsWith('--')) {
      plain.push(word);
      continue;
    }
    const [flag = '', ...joined] = word.split('=');
    const key = Object.keys(fields).find((field) => flagOf(field) === flag);
    const field = key && fields[key];
    if (!key || !field) throw new UsageError(`${typed(name)} has no ${flag}.`, help);
    if (field.type === 'boolean') {
      if (joined.length > 0) throw new UsageError(`${flag} takes no value.`, help);
      input[key] = true;
      continue;
    }
    const value = joined.length > 0 ? joined.join('=') : words[++at];
    if (value === undefined) throw new UsageError(`${flag} needs a value.`, help);
    if (field.type === 'array') input[key] = [...((input[key] as string[]) ?? []), value];
    else
      input[key] = readsInput(value, field)
        ? read()
        : isFile(field)
          ? read(value)
          : convert(flag, value, field, help);
  }

  // A program can come right after it, on the lines below.
  if (name === 'run' && plain.length === 0 && input.tab === undefined) plain.push('-');

  for (const [at, field] of places.entries()) {
    if (input[field] !== undefined) continue; // Given as a flag.
    const isNeeded = (one: string) => !optional.includes(one) && input[one] === undefined;
    // "sign-in shop team=tea" names no tab.
    if (field === 'tab' && !isNeeded(field) && plain[0]?.includes('=')) continue;
    // One can also come first, like the tab in "secret save". The others need their words more.
    if (!isNeeded(field) && plain.length <= places.slice(at + 1).filter(isNeeded).length) continue;
    if (fields[field]?.type === 'array') {
      // "read" takes two lists: first the addresses, and then everything else.
      const end = field === 'urls' ? plain.findIndex((word) => !isPlace(word)) : -1;
      const taken = plain.splice(0, end < 0 ? plain.length : end);
      if (taken.length > 0) input[field] = field === 'urls' ? taken.flatMap(spread) : taken;
      else throw new UsageError(`<${field}> is missing. Usage: matcha ${usage}`, help);
      continue;
    }
    const word = plain.shift();
    if (word === undefined) {
      throw new UsageError(`<${field}> is missing. Usage: matcha ${usage}`, help);
    }
    if (readsInput(word, fields[field])) input[field] = read();
    else input[field] = isFile(fields[field]) ? read(word) : word;
  }
  if (plain.length > 0) {
    throw new UsageError(`Too many words: ${plain.join(' ')}. Put quotes around text.`, help);
  }
  return name === 'run' ? withCode(input, read) : input;
}

const IS_CODE = /\.[cm]?[jt]s$/i;
/** "run orders.ts month=…" is an automation: its code, and what goes in its blanks. It has no other name. */
function withCode(
  input: Record<string, unknown>,
  read: (file?: string) => string,
): Record<string, unknown> {
  const { tab: file, name, blanks = [], ...rest } = input as Record<string, string>;
  const isTyped = file === '-';
  if (!file || !(isTyped || IS_CODE.test(file))) return input;
  const code = read(isTyped ? undefined : file);
  if (isTyped && code.trim() === '') {
    throw new UsageError(
      `<tab> is missing, and no program came in. Usage: matcha ${operations.run.usage}`,
      'help run',
    );
  }
  const all = [...(name === undefined ? [] : [name]), ...blanks];
  return {
    ...rest,
    tab: isTyped ? 'automation.ts' : file.replace(/.*[\\/]/s, ''),
    code,
    blanks: all,
  };
}

const isFile = (field?: Field) => /\bits file\b/i.test(field?.description ?? '');
const readsInput = (word: string, field: Field | undefined) =>
  word === '-' && field?.description?.includes('standard input');

function convert(flag: string, value: string, field: Field, help: string): unknown {
  if (field.type !== 'number' && field.type !== 'integer') return value;
  const number = Number(value);
  if (value.trim() === '' || Number.isNaN(number)) {
    throw new UsageError(`${flag} needs a number, not "${value}".`, help);
  }
  return number;
}

/** Everything about one command. */
export function helpFor(name: OperationName): string {
  const { usage, about } = operations[name];
  const fields = Object.entries(fieldsOf(name));
  const isPlace = (field: string) => usage.includes(`<${field}>`);
  const lines = fields.map(
    ([field, { type, description = '', default: normal, enum: choices }]) => {
      const label = isPlace(field)
        ? `<${field}>`
        : flagOf(field) + (type === 'boolean' ? '' : ' …');
      const some =
        choices && !description.includes(choices[0] ?? '') ? ` (${choices.join(', ')})` : '';
      const usual =
        normal === undefined || normal === false || type === 'array' ? '' : ` [${String(normal)}]`;
      return `  ${label.padEnd(18)} ${description}${some}${usual}`;
    },
  );
  return [`matcha ${usage}`, '', about, '', ...lines].join('\n').trimEnd();
}

const parts: [title: string, commands: OperationName[]][] = [
  ['Know where you are', ['status', 'log']],
  ['In one command', ['at', 'read', 'map', 'learn']],
  ['Tabs', ['open', 'go', 'back', 'close']],
  ['See', ['look', 'screenshot', 'wait', 'network', 'html']],
  ['Do', ['do', 'run', 'keep', 'click', 'type', 'choose', 'press', 'drag', 'scroll']],
  ['Files', ['download', 'upload']],
  ['Sign in', ['sign-in', 'sign-up', 'secrets', 'fill']],
  ['Keep secrets', ['secret.new', 'secret.save', 'secret.share', 'secret.tag', 'show']],
  ['Use keys', ['request', 'exec', 'secret.write']],
  ['Hide things, and write shortcuts', ['censor', 'manifest', 'manifest.set']],
  ['When you need a person', ['ask', 'answer', 'vault']],
  ['Environments', ['env.new', 'env.show', 'env.close', 'env.delete']],
];

export function helpForAll(): string {
  const lines = parts.flatMap(([title, commands]) => [
    `\n${title}`,
    ...commands.map((name) => {
      const { usage, about } = operations[name];
      return `  ${usage.padEnd(32)} ${about.split(/(?<=\.) /)[0]}`;
    }),
  ]);
  return `matcha: a web browser you drive with commands
${lines.join('\n')}

Matcha itself
  docs                             The guide. Read it once before you start.
  all                              Several commands at once, one on each line below it.
  help <command>                   Every flag of one command.
  check                            Try out the browser, and say what to do when it does not work.
  stop                             Save everything and stop Matcha.
  update                           Get the newest Matcha. Tabs and logins stay.

Every command takes --json, for exact data, and --why "<reason>", for the log.
Most take --env <name>, for another environment.
After -- nothing is a flag: matcha type t1 e5 -- "--like this"`;
}

/** For tests: every command must be in the list above. */
export const listed = parts.flatMap(([, commands]) => commands);
