import { MatchaError, type OperationName, operations } from '@matcha/protocol';
import { z } from 'zod';

/** What a flag takes, from the command list. */
interface Field {
  type?: string;
  description?: string;
  default?: unknown;
  enum?: string[];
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
  names.filter((name) => name.startsWith(`${word}.`));

/** Finds the command: "secret new github" -> secret.new, and the words that are left. */
export function findCommand(words: string[]): { name: OperationName; rest: string[] } {
  const two = words.slice(0, 2).join('.');
  if (names.includes(two as OperationName)) {
    return { name: two as OperationName, rest: words.slice(2) };
  }
  const [one = '', ...rest] = words;
  if (names.includes(one as OperationName)) return { name: one as OperationName, rest };
  const close = groupOf(one).map(typed);
  if (close.length > 0) {
    throw new UsageError(`"${one}" needs one more word: ${close.join(', ')}.`, `help ${one}`);
  }
  throw new UsageError(`There is no command "${one}".`, 'help');
}

const fieldsOf = (name: OperationName) =>
  (z.toJSONSchema(operations[name].input, { io: 'input' }).properties ?? {}) as Record<
    string,
    Field
  >;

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
  const places = [...usage.matchAll(/<(\w+)>/g)].map(([, field]) => field ?? '');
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
    if (!key || !field || field.type === 'object')
      throw new UsageError(`${typed(name)} has no ${flag}.`, help);
    if (field.type === 'boolean') {
      if (joined.length > 0) throw new UsageError(`${flag} takes no value.`, help);
      input[key] = true;
      continue;
    }
    const value = joined.length > 0 ? joined.join('=') : words[++at];
    if (value === undefined) throw new UsageError(`${flag} needs a value.`, help);
    if (field.type === 'array') input[key] = [...((input[key] as string[]) ?? []), value];
    else input[key] = readsInput(value, field) ? read() : convert(flag, value, field, help);
  }

  for (const field of places) {
    if (input[field] !== undefined) continue; // Given as a flag.
    if (fields[field]?.type === 'object') {
      input[field] = Object.fromEntries(
        plain.splice(0).map((pair) => {
          const [key = '', ...value] = pair.split('=');
          if (value.length === 0) throw new UsageError(`Write ${pair} as name=value.`, help);
          return [key, value.join('=')];
        }),
      );
      continue;
    }
    const word = plain.shift();
    if (word === undefined) {
      if (optional.includes(field)) continue;
      throw new UsageError(`<${field}> is missing. Usage: matcha ${usage}`, help);
    }
    if (readsInput(word, fields[field])) input[field] = read();
    else input[field] = fields[field]?.description?.includes('its file') ? read(word) : word;
  }
  if (plain.length > 0) {
    throw new UsageError(`Too many words: ${plain.join(' ')}. Put quotes around text.`, help);
  }
  return input;
}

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
        normal === undefined || normal === false || type === 'array' || type === 'object'
          ? ''
          : ` [${String(normal)}]`;
      return `  ${label.padEnd(18)} ${description}${some}${usual}`;
    },
  );
  return [`matcha ${usage}`, '', about, '', ...lines].join('\n').trimEnd();
}

const parts: [title: string, commands: OperationName[]][] = [
  ['Know where you are', ['status', 'log']],
  ['Tabs', ['open', 'go', 'back', 'close']],
  ['See', ['look', 'wait', 'network', 'html']],
  ['Do', ['click', 'type', 'choose', 'press', 'scroll']],
  ['Skip the clicking', ['shortcuts', 'run', 'shortcuts.save']],
  ['Sign in', ['sign-in', 'secrets', 'fill']],
  ['Keep secrets', ['secret.new', 'secret.save', 'secret.share']],
  ['Use keys', ['request', 'exec']],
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
  help <command>                   Every flag of one command.
  stop                             Save everything and stop Matcha.
  serve, key, password             Set up a server. See: matcha help serve

Every command takes --json, for exact data, and --why "<reason>", for the log.
Most take --env <name>, for another environment.`;
}

/** For tests: every command must be in the list above. */
export const listed = parts.flatMap(([, commands]) => commands);
