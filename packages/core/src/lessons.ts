import {
  type Asking,
  along,
  filled,
  isAsking,
  isLent,
  isRest,
  type Leaf,
  lettersIn,
  pairsOf,
  restOf,
  type Sending,
  type Spot,
  textIn,
  withAlong,
  withFields,
} from '@matcha/manifest';
import type { ShortcutOf } from './shortcuts.ts';

type Row = Record<string, string>;

/** What the page sent for one row, as the way to do the same for another one. */
export interface Lesson {
  /** What was in the table. */
  row: Row;
  recipe: ShortcutOf;
  url: string;
  /** What the site said that it made of that row. */
  made: Record<string, string>;
  /** The blanks that are not in there, because the page has words of its own for them. */
  own: string[];
  /** Where the site led on to, when it took the form. */
  landed?: string | undefined;
  /** What it said, when it led nowhere and sent no data. */
  words?: string[] | undefined;
  /** What was in the form of its page already, and could be what a step has set. */
  kept: Record<string, string>;
  /** What was there of a list that a step has changed. What was sent depends on that. */
  lists: Record<string, string>;
  /** What the fields of its page had in them before anyone did something there. */
  began: string[];
}

const formOf = ({ recipe }: Pick<Lesson, 'recipe'>, row?: Row) => {
  const step = recipe.steps.at(-1);
  if (!step || !isAsking(step)) return undefined;
  return restOf((row ? filled(step, row) : step) as Sending);
};

/**
 * What a step set in the form of another one can have been like that in this one already, and then nobody saw
 * it there. Now it is said in this one too.
 */
export function agreed(lesson: Lesson, other: Lesson): Lesson {
  const { recipe, kept, row } = lesson;
  const [own, its] = [formOf(lesson)?.fields, formOf(other)?.fields];
  const last = recipe.steps.at(-1);
  if (!own || !its || !last || !isAsking(last)) return lesson;
  const here = pairsOf(formOf(other, row)?.fields ?? {});
  const was = Object.entries(its).filter(
    ([name]) => !(name in own) && name in kept && textIn(here, name) === kept[name],
  );
  const all = [...Object.entries(own), ...was].sort(([a], [b]) => (a < b ? -1 : 1));
  const steps = [...recipe.steps.slice(0, -1), withFields(last, Object.fromEntries(all))];
  const left = Object.entries(kept).filter(([name]) => !was.some(([one]) => one === name));
  return { ...lesson, recipe: { ...recipe, steps }, kept: Object.fromEntries(left) };
}

/**
 * What was in the form of each of them already, and was the same. Nobody knows if it would stay like that where
 * it is not: a step can have picked just what was there. And one more for a list is only right for the same list.
 */
export const sameIn = ([first, ...others]: Lesson[]): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(first?.kept ?? {}).filter(([name, text]) =>
      others.every(({ kept }) => kept[name] === text),
    ),
  ),
  ...first?.lists,
});

/** Each part of an address, with a mark for what is from the table, and the names behind the "?". */
function partsOf({ url, row }: { url: string; row: Row }): string[] {
  const { pathname, searchParams } = new URL(url);
  const values = Object.entries(row).map(([name, value]) => [name, value.toLowerCase()]);
  const parts = pathname.split('/').map((part) => {
    const [name] = values.find(([, value]) => value && value === decoded(part).toLowerCase()) ?? [];
    return name === undefined ? part : `{${name}}`;
  });
  return [...parts, ...[...searchParams.keys()].map((name) => `?${name}`)];
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Does a form lead on to the same kind of place as it did for those on the page? What was another part each time
 * can be anything here, like the number of something new, but not the page with the form itself: many sites lead
 * back there when they did not take it.
 */
export function landsLike(lessons: Lesson[], { url, row }: { url: string; row: Row }): boolean {
  const before = lessons.flatMap(({ landed, row }) =>
    landed ? [partsOf({ url: landed, row })] : [],
  );
  const [first] = before;
  if (!first || before.length < lessons.length) return false;
  const now = partsOf({ url, row });
  const isLike = now.every((part, at) => {
    const all = new Set(before.map((one) => one[at]));
    return all.size > 1 ? part !== '' && !all.has('') : all.has(part);
  });
  const wasBack = lessons.every((one) => isBack(one, { url: one.landed ?? '', row: one.row }));
  const isWrong = !wasBack && lessons.some((one) => isBack(one, { url, row }));
  return isLike && before.every((one) => one.length === now.length) && !isWrong;
}

/**
 * A piece of a page does not say if it worked. But for those on the page it did, and when there is no new word in
 * this one, other than what is in the table, it worked here too. What went wrong always has words of its own.
 */
export function saysNothingNew(lessons: Lesson[], words: string[], rows: Row[]): boolean {
  if (!lessons.every((one) => one.words)) return false;
  const known = new Set([
    ...lessons.flatMap((one) => one.words ?? []),
    ...rows.flatMap((row) => lettersIn(Object.values(row).join(' '))),
  ]);
  return words.every((word) => known.has(word));
}

/** Is this the page that the form of that row is on? */
export function isBack(lesson: Lesson, { url, row }: { url: string; row: Row }): boolean {
  const rest = formOf(lesson, row);
  return rest !== undefined && new URL(rest.page, url).pathname === new URL(url).pathname;
}

/** Only what letters and numbers it has. A page can show #1b2c3d for what it sends as 1b2c3d. */
const plainly = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
/** Like INV-41 and INV-42. Nobody else can have the same one. */
const isCount = (texts: string[]) =>
  new Set(texts.map((text) => text.replaceAll(/\d+/g, '#'))).size < texts.length;

/**
 * Some pages fill in something by chance, like a color for a new label. It was in a field before anything of that
 * row was, so it says nothing about that row. When that is all that is different, here they are with the same.
 */
export function madeUpIn(lessons: Lesson[]): { lessons: Lesson[]; same: string[] } | undefined {
  const last = lessons.map(({ recipe }) => recipe.steps.at(-1));
  const same = new Set<string>();
  const all = lessons.map((lesson, nth): Lesson => {
    const step = last[nth];
    if (!step || !isAsking(step)) return lesson;
    const put = (leaf: Leaf, spot: Spot) => {
      const texts = last.map((one) => one && isAsking(one) && leafAt(one, spot));
      const isBegun = (text: unknown, at: number) =>
        typeof text === 'string' &&
        plainly(text) !== '' &&
        lessons[at]?.began.some((one) => plainly(one) === plainly(text));
      if (new Set(texts).size < 2 || !texts.every(isBegun) || isCount(texts as string[]))
        return leaf;
      const [text] = texts as string[];
      same.add(String(spot.at(-1)));
      return text ?? '';
    };
    const steps = [...lesson.recipe.steps.slice(0, -1), withAlong(step, put)];
    return { ...lesson, recipe: { ...lesson.recipe, steps } };
  });
  return new Set(all.map(codeOf)).size === 1 ? { lessons: all, same: [...same] } : undefined;
}

const leafAt = (step: Asking | Sending, spot: Spot) =>
  along(step).find((one) => String(one.spot) === String(spot))?.leaf;

/** What comes back can have other parts for each one. But not what the steps after it need. */
export const codeOf = ({ recipe: { steps }, lists }: Lesson): string => {
  const isLast = (at: number) => at === steps.length - 1;
  const all = steps.map((step, at) => {
    if (!isAsking(step)) return step;
    // Each page of a site lends the same, so it can be another one each time.
    // But the form of another one is another form.
    const same = withAlong(step, (one, spot) =>
      isLent(one) && 'page' in one && !isRest(spot) ? { page: '' } : one,
    );
    return isLast(at) ? { ...same, fields: {} } : same;
  });
  return JSON.stringify([all, lists]);
};
