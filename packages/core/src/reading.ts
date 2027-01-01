import { filled } from '@matcha/manifest';
import { type InputOf, MatchaError, type OutputOf } from '@matcha/protocol';
import { isUnsure, plainName } from './blanks.ts';
import { forEach, type Hears, whichRows } from './each.ts';
import { isAskedSo, learnReading, type Shelf, wantedOf } from './keeping.ts';
import { NO_CHANGE } from './outline.ts';
import type { Runner } from './ports.ts';
import { PAGES, QUESTIONS, runOne } from './shortcuts.ts';
import { type Known, say, type Trail, take } from './steps.ts';
import { jobFor, orderOf } from './table.ts';

type Row = Record<string, string>;
type Ran = OutputOf<'run'>;
type Reading = Awaited<ReturnType<typeof learnReading>>;

/** After so many that have nothing, nobody looks any more. */
const MOST_SILENT = 4;

/** How Matcha reads what a page shows, when nobody knows its data. */
export interface Eyes {
  /** Learns where these are, on a page that says them now. Gives back nothing when one of them is not there. */
  learn(tab: string, want: Row): Promise<{ isSure: boolean } | undefined>;
  read(url: string, names: string[]): Promise<{ values: Row; problem?: string | undefined }>;
}

/**
 * "matcha do" with a table and something to know. It opens the page of the first row, and someone has said
 * what is on it. That shows how the site is asked for it, and then it is asked for each row without a page.
 * What the site has other words for than its page is read on the page of each.
 */
export async function readForEach(
  runner: Runner,
  shelf: Pick<Shelf, 'siteFor'>,
  eyes: Eyes,
  input: Omit<InputOf<'do'>, 'env' | 'why'>,
): Promise<OutputOf<'do'> & { what: string }> {
  const { seconds, max } = input;
  const job = await jobFor(runner, input);
  const { steps, rows, numbers, used, unused, startOf } = job;
  const [first = {}] = rows;
  /** Those that can show if it is right, with the one first that is least like the first row. */
  const others = orderOf(job)
    .slice(1, 1 + MOST_SILENT)
    .map((at) => rows[at] ?? first);
  /** The rows that it had a page of. */
  const looked = new Set([first]);
  const empty = rows.findIndex((row) => used.some((name) => !row[name]?.trim()));
  if (empty >= 0) {
    const names = used.filter((name) => !rows[empty]?.[name]?.trim()).join(' and ');
    const problem = `Row ${numbers[empty]} has nothing for ${names}. Nothing was asked.`;
    throw new MatchaError('BAD_INPUT', problem, { next: 'docs many' });
  }
  const want = wantedOf(input.want, first);

  /** Goes to the page of a row. Gives back what went wrong, or the tab that it is in. */
  const goTo = async (row: Row, hears?: Hears) => {
    if (steps.length === 0) return (await runner.open(startOf(row))).tab;
    const trail: Trail = { tabs: new Set(), from: '' };
    const ran = await take(runner, {
      ...{ tab: startOf(row), steps: steps.map((step) => filled(step, row)) },
      ...{ seconds, trail, isRow: true, ...(hears && { hears }) },
    });
    return ran.problems.length > 0 ? ran : ([...trail.tabs].at(-1) ?? ran.tab);
  };
  const learnFrom = (tab: string, values: Row, want: Row) =>
    learnReading(runner, shelf, { tab, values, want });
  /**
   * A number of the first row can be one of the site too, by chance. So the page of another row has to ask for it in
   * the same way. One that has nothing shows nothing, and then the next one is looked at.
   */
  const isRight = async (reading: Reading): Promise<boolean> => {
    let isRefused = false;
    for (const row of others) {
      const { data = [], problems } = onlyWanted(await ask(reading, row), reading.fields);
      isRefused ||= problems.length > 0;
      const found = Object.entries(Object.assign({}, ...data.map((one) => one.values)) as Row);
      const want = Object.fromEntries(found.filter(([, value]) => value?.trim()));
      if (Object.keys(want).length === 0) continue;
      looked.add(row);
      const tab = await goTo(row);
      if (typeof tab !== 'string') return false;
      const isSo = await isAskedSo(runner, shelf, reading, { tab, values: row, want });
      await runner.close(tab).catch(() => {});
      return isSo;
    }
    return !isRefused;
  };
  const known: Known = new Map();
  const ask = ({ site, shortcut, url }: Reading, values: Row, hears?: Hears) => {
    const how = { isRow: true, known, ...(hears && { hears }) };
    return runOne(runner, { shortcut: { ...shortcut, site }, where: site, url, values, how });
  };

  const learn = async (tab: string) => {
    let problem: unknown;
    const whole = await learnFrom(tab, first, want).catch((error: unknown) => {
      // After steps, nobody can go to the page of another one by its address.
      if (!isMissing(error) || steps.length > 0) throw error;
      problem = error;
      return undefined;
    });
    const all = whole ? [whole] : [];
    for (const [name, value] of whole ? [] : Object.entries(want)) {
      const one = await orMissing(learnFrom(tab, first, { [name]: value }));
      if (one) all.push(one);
    }
    const right = await Promise.all(all.map(isRight));
    const readings = all.filter((_, at) => right[at]);
    const known = new Set(readings.flatMap(({ fields }) => fields));
    const shown = Object.fromEntries(Object.entries(want).filter(([name]) => !known.has(name)));
    if (Object.keys(shown).length === 0) return { readings, shown: [], isSure: true };
    const seen = steps.length > 0 ? undefined : await eyes.learn(tab, shown);
    if (!seen) throw problem ?? OTHER;
    return { readings, shown: Object.keys(shown), ...seen };
  };

  let learned: Awaited<ReturnType<typeof learn>> | undefined;
  const done = await forEach({
    ...{ rows, numbers, unused, names: Object.keys(want), url: startOf(first), max },
    atOnce: () => (learned?.shown.length ? PAGES : QUESTIONS),
    run: async (values, hears) => {
      if (!learned) {
        const tab = await goTo(first, hears);
        if (typeof tab !== 'string') return tab;
        learned = await learn(tab);
        // Did it not work? Then someone wants to look at that page. Now nobody does.
        await runner.close(tab).catch(() => {});
      }
      const { readings, shown, isSure } = learned;
      const data: NonNullable<Ran['data']> = [];
      for (const reading of readings) {
        const ran = onlyWanted(await ask(reading, values, hears), reading.fields);
        if (ran.problems.length > 0 || readings.length + shown.length === 1) return ran;
        data.push(...(ran.data ?? []));
      }
      const url = startOf(values);
      const page = shown.length > 0 ? await eyes.read(url, shown) : { values: {} };
      // The first page could not show which place is the right one. Then it is the same for all of the others.
      if (!isSure && page.problem && isUnsure(page.problem)) {
        hears(new MatchaError('NOT_DONE', page.problem), true);
        page.problem += ` The first page had the same in both places. Open ${url} and say which one it is, with "learn". Then do this again.`;
      }
      const problems = page.problem ? [{ name: shown.join(', '), problem: page.problem }] : [];
      data.push({ url, values: page.values, left_out: 0 });
      return { ...NOTHING, url, data, problems };
    },
  });
  const notices = [...done.notices];
  if (done.each && learned) {
    const { shown, isSure } = learned;
    const isAll = shown.length === Object.keys(want).length;
    const pages = numbers.filter((_, at) => looked.has(rows[at] ?? {}));
    if (!isAll) {
      notices.unshift(
        `It looked at the page of ${whichRows(pages)}, and asked the site for the others in the same way, without a page.`,
      );
    }
    if (shown.length > 0) {
      const from = isSure ? '' : ` Where that is, it learned from row ${numbers[0]} only.`;
      notices.push(`It read ${shown.join(' and ')} on the page of each row.${from}`);
    }
  }
  const what = [...steps.map(say), ...Object.keys(want)].join(', ');
  return { ...done, notices, what: `${what} for ${used.join(', ')}` };
}

/** Without what one answer says for the next question. */
const onlyWanted = (ran: Ran, names: string[]): Ran => ({
  ...ran,
  ...(ran.data && {
    data: ran.data.map((one) => ({
      ...one,
      values: Object.fromEntries(
        Object.entries(one.values).filter(([name]) => names.includes(name)),
      ),
    })),
  }),
});

/** When it is not there, somebody else may know where it is. */
const orMissing = <T>(work: Promise<T>): Promise<T | undefined> =>
  work.catch((error: unknown) => {
    if (!isMissing(error)) throw error;
    return undefined;
  });

const OTHER = new MatchaError(
  'NOT_DONE',
  'What comes back for another row is not what its page says. So nothing more was asked.',
  { next: 'docs shortcuts' },
);

const isMissing = (error: unknown) =>
  error instanceof MatchaError && ['NOT_FOUND', 'NOT_DONE'].includes(error.code);

const NOTHING = {
  ...{ tab: '', title: '', hidden: [], did: [], seen: [], ...NO_CHANGE },
  ...{ left_out: 0, notices: [], not_done: [] },
};

/** The names as Matcha keeps them, and not as someone typed them. */
export const eyesOf = (
  learn: (blanks: string[], tab: string) => Promise<OutputOf<'learn'>>,
  read: (url: string, names: string[]) => Promise<OutputOf<'read'>>,
): Eyes => ({
  learn: async (tab, want) => {
    const words = Object.entries(want).map(([name, value]) => `${name}=${value}`);
    const { problems, learned } = await learn(words, tab);
    return problems.length > 0 ? undefined : { isSure: learned.every(({ sure }) => sure) };
  },
  read: async (url, names) => {
    const { pages } = await read(url, names);
    const { values = {}, problems = [] } = pages[0] ?? {};
    const found = names.flatMap((name) => {
      const value = values[plainName(name)];
      return value === undefined ? [] : [[name, value] as const];
    });
    return { values: Object.fromEntries(found), problem: problems[0]?.problem };
  },
});
