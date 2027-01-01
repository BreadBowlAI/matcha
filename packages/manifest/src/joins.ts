import { allAt, isGroup, isNote, type Path } from './fields.ts';

/** What sites call the number of a thing, or the short name that others know it by. */
const KEY = /^_?(?:id|iid|pk|key|code|slug|uuid|guid|number)$/i;
/** The same behind the name of what it is the number of, like in "project_id". */
const OF_KEY = /[_-]?(?:id|key|code|slug|uuid|guid|number)$/i;

interface Wanted {
  /** What someone calls it. */
  name: string;
  says: (text: string) => boolean;
  /** Where the list is from. */
  address: string;
}

export interface Joined {
  /** Where the thing says which one of the list it belongs to. */
  from: Path;
  list: Path;
  /** What the list calls that. */
  key: string;
  /** Where one of the list says what was wanted, and the words there. */
  value: Path;
  said: string;
}

/**
 * Many sites say only the number of what something belongs to, like project_id: 2, and have the names of all projects
 * in a list. This finds the one in the list that says what someone saw, and where the thing has its number.
 */
export function joinedIn(
  data: unknown,
  other: unknown,
  { name, says, address }: Wanted,
): Joined | undefined {
  const numbers = scalarsIn(data);
  const last =
    address
      .replace(/[?#].*/s, '')
      .split('/')
      .filter(Boolean)
      .at(-1) ?? '';
  for (const list of listsIn(other)) {
    const rows = (allAt(other, list)[0] as unknown[]).filter(isGroup);
    for (const row of rows) {
      const value = scalarsIn(row)
        .filter(({ path, text }) => !KEY.test(String(path.at(-1))) && says(text))
        .toSorted((a, b) => a.path.length - b.path.length)[0];
      if (!value) continue;
      for (const key of Object.keys(row).filter((one) => KEY.test(one))) {
        const number = String(row[key]);
        // Two with the same number are not what anyone means with it.
        if (rows.filter((one) => String(one[key]) === number).length !== 1) continue;
        const words = [name, last, ...list.map(String)];
        const from = numbers.find(({ path, text }) => text === number && isOf(path, words))?.path;
        if (from) return { from, list, key, value: value.path, said: value.text };
      }
    }
  }
  return undefined;
}

/** Is that the number of one of these? Many things have the number 2. */
function isOf(path: Path, words: string[]): boolean {
  const [before = '', own = ''] = ['', ...path.map(String)].slice(-2);
  const small = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
  const it = small(KEY.test(own) ? before : own.replace(OF_KEY, ''));
  const isLike = (word: string) => {
    const one = small(word).replace(/(?:ies|es|s)$/, '');
    return one.length > 2 && (it.startsWith(one) || one.startsWith(it) || it.endsWith(one));
  };
  return it.length > 2 && words.some(isLike);
}

/** All texts and numbers that are not in a list. */
function scalarsIn(data: unknown, path: Path = []): { path: Path; text: string }[] {
  if (typeof data === 'string' || typeof data === 'number') return [{ path, text: String(data) }];
  if (!isGroup(data)) return [];
  return Object.entries(data).flatMap(([name, one]) =>
    isNote(name) ? [] : scalarsIn(one, [...path, name]),
  );
}

/** All lists of things that are not inside of another list. With only one in it, it says nothing. */
function listsIn(data: unknown, path: Path = []): Path[] {
  if (Array.isArray(data)) return data.filter(isGroup).length > 1 ? [path] : [];
  if (!isGroup(data)) return [];
  return Object.entries(data).flatMap(([name, one]) =>
    isNote(name) || name.startsWith('(') ? [] : listsIn(one, [...path, name]),
  );
}
