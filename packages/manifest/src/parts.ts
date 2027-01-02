import { isCss, isGroup, short, textOf } from './fields.ts';
import { namesIn, textAt } from './shown.ts';

/** With more than these it is no help any more. */
const [MOST_LISTS, MOST_IN_ROW, MOST_NAMED, MOST_SINGLE] = [3, 12, 8, 6];
const [LONGEST, MOST_LETTERS] = [50, 1_700];
/** Two of a kind are mostly how a page is built, like the left side and the right one. */
const FEWEST_ROWS = 3;
/** A reader of a page stops counting there. */
const MOST_ROWS = 40;
/** What is in fewer of the rows says little about them. */
const IN_MOST = 0.5;

type Row = Record<string, unknown>;
interface Part {
  way: string;
  says: string;
  /** What the page calls it, like the head of a column. */
  called: string;
  count: number;
}

/**
 * What a page has that can be asked for, for someone who asked for what it does not have. Its lists first, each
 * with what is in most of its rows. Then what it says by a name, and what is there only once. Beside each is one
 * of what it says. `page` is a page as data, with the selectors as names.
 */
export function partsIn(page: Record<string, unknown>, url: string): string[] {
  const { origin } = new URL(url);
  const saysOf = (one: unknown): { to: string; says: string; called: string }[] => {
    if (!isGroup(one)) return [];
    const words = [one['@text'], one['@own'], one['@alt'], one['@datetime']].find(Boolean);
    const called = typeof one['@called'] === 'string' ? one['@called'].replace(/\s*:$/, '') : '';
    const link = typeof one['@href'] === 'string' ? one['@href'] : '';
    const to = link.startsWith(`${origin}/`) ? link.slice(origin.length) : link;
    return [
      ...(typeof words === 'string' ? [{ to: '', says: words, called }] : []),
      ...(to && !to.endsWith('#') ? [{ to: '@href', says: to, called: '' }] : []),
    ];
  };
  const entries = Object.entries(page).flatMap(([name, all]) => {
    const rows = Array.isArray(all) ? all.filter(isGroup) : [];
    return isCss(name) && rows.length > 0 ? [{ name, rows }] : [];
  });
  const partsOf = (rows: Row[]): Part[] => {
    const found = new Map<string, Part>();
    for (const row of rows) {
      const inside = Object.entries(row).flatMap(([name, all]) => {
        const first = Array.isArray(all) ? all.map(saysOf).find(({ length }) => length > 0) : [];
        return (first ?? []).map(({ to, ...one }) => ({ way: name + to, ...one }));
      });
      const own = saysOf(row).map(({ to, ...one }) => ({ way: to, ...one }));
      for (const { way, ...one } of [...own, ...inside]) {
        const known = found.get(way);
        found.set(way, { way, ...(known ?? one), count: (known?.count ?? 0) + 1 });
      }
    }
    return [...found.values()].filter(({ count }) => count >= rows.length * IN_MOST);
  };
  const lists = entries
    .filter(({ rows }) => rows.length >= FEWEST_ROWS)
    .map(({ name, rows }) => ({ name, rows, parts: partsOf(rows) }))
    .sort((a, b) => b.rows.length * b.parts.length ** 2 - a.rows.length * a.parts.length ** 2);

  const told = new Set<string>();
  const isNew = ({ says }: { says: string }) => !told.has(says);
  const lines: string[] = [];
  const add = (way: string, { says, called }: Pick<Part, 'says' | 'called'>) => {
    told.add(says);
    lines.push(`${way}  ${short(says, LONGEST)}${called ? `  (${called})` : ''}`);
  };
  let count = 0;
  for (const { name, rows, parts } of lists) {
    // The same rows once more, by the name of something around them or in them.
    if (parts.filter(isNew).length <= parts.length / 2) continue;
    if (++count > MOST_LISTS) break;
    const many = rows.length < MOST_ROWS ? rows.length : `${MOST_ROWS} or more`;
    // What a row says itself is asked for with its own name.
    const own = parts.filter(({ way }) => !way.startsWith('('));
    const inside = parts.filter(({ way }) => way.startsWith('(')).slice(0, MOST_IN_ROW);
    lines.push(`${name}[]  ${many} of them${inside.length > 0 ? ', and in each:' : ''}`);
    for (const one of own) add(`${name}[]${one.way}`, one);
    for (const one of inside) add(`  ${one.way}`, one);
  }
  // Words with a ":" behind them are there to say what comes next. Others only stand beside it.
  const named = namesIn(page)
    .map(({ path, label }) => ({
      way: textOf(path),
      says: textAt(page, path) ?? '',
      called: label,
    }))
    .filter(({ way }) => way.includes(':]') || /\(t[hd]\)=/.test(way));
  for (const one of named.slice(0, MOST_NAMED)) add(one.way, one);
  const single = entries.flatMap(({ name, rows: [one, ...others] }) =>
    // A link that is there once is mostly a way to another page.
    others.length > 0 || one?.['@in']
      ? []
      : saysOf(one).map(({ to, ...one }) => ({ way: name + to, ...one })),
  );
  for (const one of single.filter(isNew).slice(0, MOST_SINGLE)) add(one.way, one);

  let letters = 0;
  return lines.filter((line) => {
    letters += line.length + 1;
    return letters <= MOST_LETTERS;
  });
}
