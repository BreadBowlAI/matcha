import { MatchaError } from '@matcha/protocol';
import { type AnyNode, type ObjectExpression, parse } from 'acorn';
import type { Manifest } from './manifest.ts';
import { readManifest } from './read.ts';
import type { Shortcut } from './shortcuts.ts';
import { importOf, listOf, named, wordsIn, writeManifest } from './write.ts';

/** Do these say the same? In which order the names of a group are does not matter. */
function isSame(one: unknown, other: unknown): boolean {
  if (typeof one !== 'object' || typeof other !== 'object' || !one || !other) return one === other;
  const [names, others] = [Object.keys(one), Object.keys(other)];
  return (
    Array.isArray(one) === Array.isArray(other) &&
    names.length === others.length &&
    names.every(
      (name) =>
        Object.hasOwn(other, name) && isSame(one[name as never], other[name as never] as unknown),
    )
  );
}

/** Changes one place in a text. The last ones first, so that the others stay where they are. */
type Change = { from: number; to: number; text: string };
const withChanges = (code: string, changes: Change[]) =>
  changes
    .toSorted((a, b) => b.from - a.from)
    .reduce((text, { from, to, text: put }) => text.slice(0, from) + put + text.slice(to), code);

const nameOf = (node: AnyNode) =>
  node.type === 'Identifier' ? node.name : node.type === 'Literal' ? String(node.value) : '';

const partCalled = (group: ObjectExpression, name: string) =>
  group.properties.find((one) => one.type === 'Property' && nameOf(one.key) === name);

/** Where something new goes in { … }, with a comma before it when there has to be one. */
function atEndOf(group: ObjectExpression, code: string, lines: string[], space: string): Change {
  const last = group.properties.at(-1);
  const from = last?.end ?? group.start + 1;
  const [rest = ''] = /^\s*,/.exec(code.slice(from)) ?? [];
  const comma = last && !rest ? ',' : '';
  // What is written behind the last one, like a note, stays there.
  const [behind = ''] = /^[^\n}]*/.exec(code.slice(from + rest.length)) ?? [];
  const at = from + rest.length + (behind.trim().startsWith('//') ? behind.length : 0);
  const isClosed = !/^\s*\n/.test(code.slice(at));
  return {
    from: at,
    to: isClosed ? group.end - 1 : at,
    text: `${comma}\n${lines.join('\n')}${isClosed ? `\n${space}` : ''}`,
  };
}

/** The text of the manifest with the shortcut in it. Undefined when it is written in some other way. */
function changed(code: string, shortcut: Shortcut): string | undefined {
  const { body } = parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  const main = body.find((one) => one.type === 'ExportDefaultDeclaration')?.declaration;
  const what = main?.type === 'CallExpression' ? main.arguments[1] : undefined;
  if (what?.type !== 'ObjectExpression') return undefined;
  const lines = listOf(named(shortcut.name), shortcut, '    ');
  const changes: Change[] = [];

  const shortcuts = partCalled(what, 'shortcuts');
  if (!shortcuts) {
    changes.push(atEndOf(what, code, ['  shortcuts: {', ...lines, '  },'], ''));
  } else {
    const all = shortcuts.type === 'Property' ? shortcuts.value : undefined;
    if (all?.type !== 'ObjectExpression') return undefined;
    const old = partCalled(all, shortcut.name);
    if (old) {
      // What is said above it is about the old steps.
      const above = /(?:^[ \t]*\/\/[^\n]*\n)*[ \t]*(?![\s\S])/m.exec(code.slice(0, old.start));
      const [comma = ''] = /^\s*,/.exec(code.slice(old.end)) ?? [];
      const from = old.start - (above?.[0].length ?? 0);
      changes.push({ from, to: old.end + comma.length, text: lines.join('\n') });
    } else changes.push(atEndOf(all, code, lines, '  '));
  }

  const known = body.filter((one) => one.type === 'ImportDeclaration');
  const has = known.flatMap(({ specifiers }) => specifiers.map(({ local }) => local.name));
  const missing = [...new Set(shortcut.steps.flatMap(wordsIn))].filter((one) => !has.includes(one));
  const [first] = known;
  if (missing.length > 0) {
    const text = importOf([
      ...(first?.specifiers.map(({ local }) => local.name) ?? []),
      ...missing,
    ]);
    const isPlain = first?.specifiers.every(
      (one) => one.type === 'ImportSpecifier' && nameOf(one.imported) === one.local.name,
    );
    changes.push(
      first && isPlain
        ? { from: first.start, to: first.end, text }
        : { from: 0, to: 0, text: `${importOf(missing)}\n` },
    );
  }
  return withChanges(code, changes);
}

/**
 * Puts a shortcut in a manifest and leaves all else as someone wrote it, with their notes. It is read
 * again after that, and has to say what it said before, and the shortcut.
 */
export function withShortcut(code: string, old: Manifest, shortcut: Shortcut): string {
  const others = old.shortcuts.filter(({ name }) => name !== shortcut.name);
  const wanted: Manifest = { ...old, shortcuts: [...others, shortcut] };
  const byName = ({ shortcuts, ...rest }: Manifest) => ({
    ...rest,
    shortcuts: Object.fromEntries(shortcuts.map((one) => [one.name, one])),
  });
  try {
    const next = changed(code, shortcut);
    if (next && isSame(byName(readManifest(next)), byName(wanted))) return next;
  } catch (error) {
    if (!(error instanceof MatchaError || error instanceof SyntaxError)) throw error;
  }
  if (writeManifest(old).trim() === code.trim()) return writeManifest(wanted);
  throw new MatchaError(
    'BAD_INPUT',
    `The manifest of ${old.site} is written in a way that Matcha can't add to. Put this in its "shortcuts", and give all of it to: matcha manifest set -\n${listOf(named(shortcut.name), shortcut, '').join('\n')}`,
    { next: `manifest ${old.site}` },
  );
}
