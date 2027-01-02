import {
  type Asking,
  blanksIn,
  blanksOf,
  blanksOfText,
  type Doing,
  filled,
  inShort,
  isAsking,
  madeIn,
  type Sending,
  type WayFound,
} from '@matcha/manifest';
import { type InputOf, MatchaError, type OutputOf } from '@matcha/protocol';
import { putsFor } from './do.ts';
import { forEach, type Hears, readTable, rowsToDo, whichRows } from './each.ts';
import { namesIn } from './hide.ts';
import { type Shelf, shortcutFrom } from './keeping.ts';
import {
  agreed,
  codeOf,
  isBack,
  type Lesson,
  landsLike,
  madeUpIn,
  sameIn,
  saysNothingNew,
} from './lessons.ts';
import { checkNamed, isTab } from './names.ts';
import type { Runner, WorkedOut } from './ports.ts';
import {
  ALL,
  addressOf,
  asksFor,
  checkValues,
  MANY_PAGES,
  PAGES,
  QUESTIONS,
  runOne,
} from './shortcuts.ts';
import {
  checkPlace,
  isForAll,
  type Landing,
  OtherForm,
  readSteps,
  type Step,
  say,
  type Trail,
  take,
} from './steps.ts';

type Ran = OutputOf<'run'>;
type Row = Record<string, string>;
type Input = Omit<InputOf<'do'>, 'env' | 'why'>;
type Where = Pick<Shelf, 'siteFor'>;

/** After so many that show nothing, nobody looks any more. */
const MOST_SILENT = 4;
/** So many go one after the other, as long as they can show something. */
const MOST_ALONE = 6;
/** When so many got stuck on the page, one after the other, the next one will too. */
const MOST_STUCK = 5;
/** So many names of fields are enough to see what it is about. */
const MOST_NAMED = 3;

/**
 * "matcha do" with a table. It does the first rows on the page, one after the other, and looks at what the
 * page sends. Did two of them send just the same, but for what is in the table? Then that is how the site is
 * told, and the others need no page. If not, it does each of them on the page.
 */
export async function doForEach(
  runner: Runner,
  shelf: Where,
  input: Input,
): Promise<OutputOf<'do'> & { what: string }> {
  const { tab: place, seconds, max } = input;
  const job = await jobFor(runner, input);
  const { steps, rows, numbers, used, unused, seen, startOf } = job;
  const [first = {}] = rows;
  const what = `${steps.map(say).join(', ')} for ${used.join(', ')}`;
  if (steps.some(isAsking)) return { ...(await askForEach(runner, input, job)), what };

  const learned = new Learned(runner, shelf, job);
  const onPage: Row[] = [];
  let stuck = 0;
  /** How many were done without a page. */
  let quick = 0;
  const walk = async (row: Row, hears: Hears): Promise<Ran> => {
    const isHere = row === first && isTab(place);
    const trail: Trail = { tabs: new Set(), from: '' };
    const old = isHere ? await runner.requests(place) : [];
    onPage.push(row);
    const ran = await take(runner, {
      ...{ tab: isHere ? place : startOf(row), steps: steps.map((step) => filled(step, row)) },
      ...{ seconds, hears, trail, isRow: true },
    });
    const isStuck = ran.problems.length > 0;
    stuck = isStuck ? stuck + 1 : 0;
    if (stuck === MOST_STUCK) hears(new Error('All of them get stuck.'), true);
    if (!isStuck) {
      // It waited for these, so they are there.
      const said = Object.fromEntries(seen.map((name) => [name, row[name] ?? '']));
      const isBack = !ran.url || (trail.from && placeOf(ran.url) === placeOf(trail.from));
      const answer = isBack ? undefined : placeOf(ran.url);
      ran.data = [dataOf(ran.url, { ...(answer && { answer }), ...said })];
      await learned.from(row, { ran, tabs: [...trail.tabs], old: old.map((one) => one.request) });
    }
    if (!isHere && !(row === first && isStuck)) await closeAll(runner, trail);
    return ran;
  };

  const done = await forEach({
    ...{ rows, numbers, unused, names: [], url: startOf(first), max, order: orderOf(job) },
    isOnlyDone: steps.some((step) => step.do !== 'see' && step.do !== 'go'),
    isAlone: () => learned.isAlone(onPage.length),
    atOnce: () => (quick > 0 ? QUESTIONS : PAGES),
    run: async (row, hears) => {
      const ran = await learned.run(row, hears);
      if (!ran) return walk(row, hears);
      if (ran.problems.length === 0) quick += 1;
      return ran;
    },
  });
  const notices = [...done.notices];
  const which = (some: Row[]) =>
    whichRows(numbers.filter((_, at) => some.includes(rows[at] ?? {})));
  if (done.each && quick > 0) {
    notices.unshift(
      `It did ${which(onPage)} on the page, and the others the way that the page sent those, without a page.`,
    );
    if (learned.isOver) notices.push(`It went on with pages, because ${learned.why}.`);
    if (learned.same.length > 0) {
      const names = learned.same.join(' and ');
      notices.push(
        `The page makes up another ${names} each time. All those without a page got the same one.`,
      );
    }
    if (learned.unsent.length > 0) {
      notices.push(
        `The page sent nothing for ${which(learned.unsent)}. Mostly that is because it was like that already.`,
      );
    }
  } else if (done.each && learned.why && rows.length >= MANY_PAGES) {
    notices.push(`It did each row on a page, because ${learned.why}.`);
  }
  const isGuess = quick === 0 || learned.isGuess;
  if (done.each && isGuess && steps.at(-1)?.do !== 'see') notices.push(NOBODY_LOOKED);
  return { ...done, notices, what };
}

/** Someone has said how the site is asked or told, so there is nothing to learn from a page. */
async function askForEach(
  runner: Runner,
  { tab: place, seconds, max }: Input,
  { steps, rows, numbers, unused, startOf }: Job & Pick<Starting, 'startOf'>,
): Promise<OutputOf<'do'>> {
  const [first = {}] = rows;
  const names = asksFor(steps);
  const isQuick = steps.every(isAsking);
  const putsOf = (row: Row) => putsFor(steps, startOf(row), row) as ReturnType<typeof putsFor>;
  putsOf(first);
  return forEach({
    ...{ rows, numbers, unused, names, url: startOf(first), max, isOnlyDone: names.length === 0 },
    atOnce: () => (isQuick ? QUESTIONS : PAGES),
    run: async (row, hears, leads) => {
      const isHere = row === first && isTab(place);
      const trail: Trail = { tabs: new Set(), from: '' };
      const ran = await take<Step>(runner, {
        ...{ tab: isHere ? place : startOf(row), steps, ...putsOf(row) },
        ...{ seconds, hears, leads, trail, isRow: true, max: ALL },
      });
      if (!isHere && !(row === first && ran.problems.length > 0)) await closeAll(runner, trail);
      return ran;
    },
  });
}

/** Nobody goes on from a hundred tabs. Only where the first one got stuck, someone wants to look. */
const closeAll = (runner: Runner, { tabs }: Trail) =>
  Promise.all([...tabs].map((tab) => runner.close(tab).catch(() => {})));

/**
 * Two things that are much alike show little: inside of a site, the first two issues can have the numbers 1 and 2
 * too, and the tenth one 312. So after the first one comes the one that is least like it, by its address. What is
 * new has no address yet, and is made in the order of the table.
 */
export function orderOf({ rows, used, places }: Pick<Job, 'rows' | 'used' | 'places'>): number[] {
  const all = [...rows.keys()];
  const [first = {}] = rows;
  const sizeOf = (value = '') => (/^\d{1,15}$/.test(value) ? Number(value) : 0);
  const unlike = (row: Row) => [
    places.filter((name) => row[name] !== first[name]).length,
    places.reduce((sum, name) => sum + sizeOf(row[name]), 0),
  ];
  const isMore = ([a = 0, b = 0]: number[], [c = 0, d = 0]: number[]) =>
    a > c || (a === c && b > d);
  let [second, most] = [1, [0, 0]];
  for (const at of all.slice(1)) {
    const row = rows[at] ?? {};
    // One with an empty cell shows nothing.
    if (!used.every((name) => row[name]?.trim()) || !isMore(unlike(row), most)) continue;
    [second, most] = [at, unlike(row)];
  }
  return places.length === 0 ? all : [...new Set([0, second, ...all])].slice(0, all.length);
}

const NOBODY_LOOKED =
  'No step looks at what came of it, so "done" only means that all of it was filled in and pressed. End with what the page says when it worked, like see:Saved.';

interface Job {
  steps: Doing[];
  rows: Row[];
  /** Which row of the table each one is. */
  numbers: number[];
  /** The blanks that something is done with. */
  used: string[];
  /** Those of them that say where to go, and so which thing is meant. */
  places: string[];
  /** Those that it only looks for on the page. */
  seen: string[];
  /** What else the table says about each of them. */
  unused: Row[];
  isNew: boolean;
}

interface Starting {
  /** Where a row begins: a tab is only for the first one. */
  startOf: (row: Row) => string;
}

/** What to do for a whole table. All of it is looked at before the first row is done. */
export async function jobFor(runner: Runner, input: Input): Promise<Job & Starting> {
  const { tab: place } = input;
  const job = jobIn(input);
  const began = isTab(place) ? await addressOf(runner, place) : '';
  /** Each row begins where the first one did. */
  const startOf = (row: Row) => {
    const start = filled({ do: 'go', address: place }, row);
    return isTab(place) || start.do !== 'go' ? began : start.address;
  };
  checkPlace(startOf(job.rows[0] ?? {}));
  return { ...job, startOf };
}

/** A name can have spaces in the table, and a blank is one word. */
const blankOf = (name: string) => name.trim().replaceAll(/\W+/g, '_').toLowerCase();

function jobIn(input: Input): Job {
  const { tab: place, steps: words, files, each = '', rows: only, new: isNew, want } = input;
  if (words.length + want.length === 0) {
    const problem =
      'Say what to do for each row, like "Name={name}" Save see:Saved. Or what to read there, like --want total=12.50';
    throw new MatchaError('BAD_INPUT', problem, { next: 'docs many' });
  }
  const steps = readSteps(words, files).map(checkStep);
  if (want.length > 0 && steps.some(isAsking)) {
    const problem = 'A get(…) says itself what to read, so leave out --want.';
    throw new MatchaError('BAD_INPUT', problem, { next: 'docs data' });
  }
  const isLook = (step: Doing) => step.do === 'see';
  const inPlace = isTab(place) ? [] : blanksOfText(place);
  // What one step reads, the next ones know. All else has to be in the table.
  const needed = new Set([...inPlace, ...blanksOf({ steps })]);
  const usedIn = (some: Doing[]) => some.flatMap(blanksIn).filter((name) => needed.has(name));
  const places = new Set([...inPlace, ...usedIn(steps.filter((step) => step.do === 'go'))]);
  const used = new Set([...places, ...usedIn(steps.filter((step) => !isLook(step)))]);
  const looked = new Set(usedIn(steps.filter(isLook)));
  const seen = [...looked].filter((name) => !used.has(name));
  const blanks = [...used, ...seen];
  const table = readTable(each);
  const columns = Object.keys(table[0] ?? {});
  const has = `The table has ${columns.map((name) => `{${blankOf(name)}}`).join(', ')}.`;
  const unknown = blanks.filter(
    (blank) => !columns.some((name) => blankOf(name) === blank.toLowerCase()),
  );
  const problem =
    blanks.length === 0
      ? `Say where what is in the table goes, like "Title={title}". ${has}`
      : unknown.length > 0 && `Nothing in the table is called {${unknown.join('} or {')}}. ${has}`;
  if (problem) throw new MatchaError('BAD_INPUT', problem, { next: 'docs many' });
  const numbers = rowsToDo(only, table.length);
  const picked = numbers.map((number) => Object.entries(table[number - 1] ?? {}));
  const rows = picked.map((row) =>
    Object.fromEntries(
      blanks.map((blank) => [
        blank,
        row.find(([name]) => blankOf(name) === blank.toLowerCase())?.[1] ?? '',
      ]),
    ),
  );
  checkNamed(...rows.flatMap((row) => Object.values(row)));
  // All of them are looked at before the first one is done.
  const all: Doing[] = isTab(place) ? steps : [{ do: 'go', address: place }, ...steps];
  for (const [at, row] of rows.entries()) {
    try {
      checkValues({ name: 'do', steps: all }, row);
    } catch (error) {
      if (!(error instanceof MatchaError)) throw error;
      const { code, message, next } = error;
      throw new MatchaError(code, `Row ${numbers[at]}: ${message}`, { next });
    }
  }
  const isUsed = (name: string) => [...used].some((one) => one.toLowerCase() === blankOf(name));
  const unused = picked.map((row) => Object.fromEntries(row.filter(([name]) => !isUsed(name))));
  return { steps, rows, numbers, used: [...used], places: [...places], seen, unused, isNew };
}

function checkStep(step: Step): Doing {
  if (step.do !== 'give' && step.do !== 'drag') return step;
  const problem = `"${say(step)}" can't be done for a table. Take the steps for each one by itself.`;
  throw new MatchaError('BAD_INPUT', problem);
}

/** Most forms lead to what they made. Some sites have its number only behind the "?". */
function placeOf(url: string): string {
  const { pathname, search, hash } = new URL(url);
  const isBehind = /\d/.test(search) && !/\d/.test(pathname);
  return pathname + (isBehind ? search : '') + hash;
}

const dataOf = (url: string, values: Record<string, string>) => ({ url, values, left_out: 0 });

interface Walked {
  ran: Ran;
  /** All that it was in. */
  tabs: string[];
  /** What its tab had sent before. */
  old: string[];
}

interface OnPage {
  ran: Ran;
  /** What the site itself said of that row. */
  said?: ReturnType<typeof dataOf>;
}

/** Rows that a page says with the same words of its own, like 4 for "High". */
interface Group {
  /** All of them showed the same. Two are enough to know how it is done without a page. */
  lessons: Lesson[];
  /** It worked once. */
  isTried: boolean;
  /** One showed something else than the others, or the site does not take it. */
  isOff: boolean;
}

/** What the rows so far have shown of how the site is told. */
class Learned {
  /** Why it can't be done without a page. */
  why: string | undefined;
  /** For these, the page sent nothing. */
  readonly unsent: Row[] = [];
  /** What the page makes up for each one. All those without a page get the same there. */
  same: string[] = [];
  /** From now on, each one is done on the page. */
  isOver = false;
  /** One of them counts as done only because it led to the same place as those on the page. */
  isGuess = false;
  readonly #runner: Runner;
  readonly #shelf: Where;
  readonly #job: Job;
  readonly #groups = new Map<string, Group>();
  readonly #walked: OnPage[] = [];
  /** The blanks that the page has words of its own for. */
  #own: string[] | undefined;
  #isKnown = false;
  #isTried = false;
  /** Rows that showed nothing. */
  #silent = 0;

  constructor(runner: Runner, shelf: Where, job: Job) {
    this.#runner = runner;
    this.#shelf = shelf;
    this.#job = job;
  }

  /** As long as the next row can show something, it goes by itself. */
  isAlone(walked: number): boolean {
    return this.#isKnown ? !this.#isTried : !this.isOver && walked < MOST_ALONE;
  }

  /** Empty can be told in many ways, and only the page knows which one is right. */
  #isWhole = (row: Row) => this.#job.used.every((name) => row[name]?.trim());
  #valuesOf = (row: Row) =>
    Object.fromEntries(this.#job.used.map((name) => [name, row[name] ?? '']));
  #groupOf(row: Row): Group {
    const key = JSON.stringify((this.#own ?? []).map((name) => row[name]));
    const group = this.#groups.get(key) ?? { lessons: [], isTried: false, isOff: false };
    this.#groups.set(key, group);
    return group;
  }

  async from(row: Row, { ran, ...walked }: Walked): Promise<void> {
    const one: OnPage = { ran };
    if (!this.isOver && this.#isWhole(row)) await this.#learn(row, one, walked);
    this.#walked.push(one);
    if (this.#isKnown) for (const old of this.#walked.splice(0)) tidy(old);
  }

  async #learn(row: Row, one: OnPage, walked: Omit<Walked, 'ran'>): Promise<void> {
    const found = await this.#lessonIn(row, walked).catch((error: unknown) => {
      if (error instanceof MatchaError) return 'nobody could see what it sent';
      throw error;
    });
    if (found === undefined) {
      this.unsent.push(row);
      this.#silent += 1;
      this.isOver ||= !this.#own && this.#silent >= MOST_SILENT;
      return;
    }
    if (typeof found === 'string') {
      this.#silent += 1;
      // The next one can still show it: in this one, a number can be there twice by chance.
      if (this.#own || this.#silent >= MOST_SILENT) this.#stop(found);
      this.why = found;
      return;
    }
    const { made, url, own } = found;
    if (Object.keys(made).length > 0) one.said = dataOf(url, made);
    const before = this.#own ?? own;
    // In this one, a number of the table and one of the site are the same by chance.
    if (before.some((name) => !own.includes(name))) return;
    // And then it was so in those before it.
    if (before.length < own.length) this.#groups.clear();
    this.#own = own;
    const group = this.#groupOf(row);
    const now = group.lessons.reduce(agreed, found);
    group.lessons = [...group.lessons.map((one) => agreed(one, now)), now];
    const isLike = () => new Set(group.lessons.map(codeOf)).size === 1;
    let why = 'it sends something else each time';
    const madeUp = isLike() ? undefined : madeUpIn(group.lessons);
    if (madeUp && this.#job.isNew) {
      group.lessons = madeUp.lessons;
      this.same = madeUp.same;
    } else if (madeUp) why = aNew(madeUp.same.join(' and '));
    if (!isLike()) group.isOff = true;
    this.#isKnown = [...this.#groups.values()].some(isLearned);
    this.why = own.length > 0 ? OTHER_WORDS : why;
    if (group.isOff && own.length === 0) this.#stop(this.why);
  }

  #stop(why: string): void {
    this.why = why;
    this.isOver = true;
    this.#isKnown = false;
    this.#groups.clear();
  }

  /** Why there is none, in words. And nothing at all when the page sent nothing. */
  async #lessonIn(
    row: Row,
    { tabs: [tab = '', ...others], old }: Omit<Walked, 'ran'>,
  ): Promise<Lesson | string | undefined> {
    const values = this.#valuesOf(row);
    const texts = [
      ...Object.values(values),
      ...this.#job.steps.map((step) => JSON.stringify(step)),
    ];
    if (texts.some((text) => namesIn(text).length > 0)) return 'a secret goes along';
    if (others.length > 0) return 'it goes on in another tab';
    const worked = await this.#runner.workOut(tab, values, {});
    const [one, ...more] = worked.sent.filter((id) => !old.includes(id));
    if (!one) return undefined;
    if (more.length > 0) return 'a page sends several things for it';
    const found = this.#wayIn(worked, one);
    if (found)
      return typeof found === 'string'
        ? found
        : this.#lessonOf({ tab, values, row }, one, worked, found);
    const { near } = worked;
    if (near?.request !== one) return OTHER_WORDS;
    const isIn = ([name]: [string, string]) => !near.lacks.includes(name);
    const rest = Object.fromEntries(Object.entries(values).filter(isIn));
    const again = await this.#runner.workOut(tab, rest, {});
    const way = this.#wayIn(again, one);
    if (!way || typeof way === 'string') return way ?? OTHER_WORDS;
    return this.#lessonOf({ tab, values, row }, one, again, way, near.lacks);
  }

  /** The way that this was sent, or why it can't be taken for others. */
  #wayIn({ ways, copied }: WorkedOut, request: string): WayFound | string | undefined {
    const whole = copied.find((one) => one.request === request && !one.isLeftOut);
    if (whole && !this.#job.isNew) return ALL_OF_IT;
    return whole?.way ?? ways.find(({ requests }) => requests.at(-1) === request);
  }

  async #lessonOf(
    { tab, values, row }: { tab: string; values: Row; row: Row },
    request: string,
    { url, kept = {}, lists = {}, filled = {}, began = {} }: WorkedOut,
    way: WayFound,
    own: string[] = [],
  ): Promise<Lesson | string> {
    const byCode = filled[request]?.slice(0, MOST_NAMED).join(' and ');
    if (byCode) return `only the page knows what goes in ${byCode}`;
    const how = { url, name: 'do', about: undefined };
    const { site, shortcut } = await shortcutFrom(this.#shelf, way, how);
    // Once it has gone to another page, a browser no longer knows what came back.
    const { body } = await this.#runner.requestOf(tab, request).catch(() => ({ body: '' }));
    const made = madeOf(body, way.steps.at(-1));
    const landed = await this.#runner
      .landed(tab, request, this.#wordsFor(row))
      .catch(() => undefined);
    // Code of the page has written it there, and without a page nobody runs that.
    if (landed && !landed.words && !landed.isSeen) return 'only the page shows if it worked';
    const recipe = { ...shortcut, site };
    const its = {
      ...(landed?.words ? { words: landed.words } : { landed: landed?.url }),
      ...{ kept: kept[request] ?? {}, lists: lists[request] ?? {} },
      began: began[request] ?? [],
    };
    return { row: values, recipe, url, own, made, ...its };
  }

  /** What a page has to say when it worked: all that the steps look for at the end. */
  #wordsFor(row: Row): string[] {
    const { steps } = this.#job;
    const last = steps.findLastIndex((step) => step.do !== 'see');
    return steps.slice(last + 1).flatMap((step) => {
      const done = filled(step, row);
      return done.do === 'see' ? done.text : [];
    });
  }

  /** Has someone seen what happens when this is another one? If not, only the page knows what goes along with it. */
  #isSeen(row: Row, { lessons }: Group): boolean {
    return this.#job.used.every((name) => {
      const all = new Set(lessons.map((one) => one.row[name]));
      return all.size > 1 || all.has(row[name]) || this.#own?.includes(name);
    });
  }

  /** Does it without a page. Gives nothing when it can't, and then nothing was done. */
  async run(row: Row, hears: Hears): Promise<Ran | undefined> {
    const values = this.#valuesOf(row);
    const group = this.#groupOf(row);
    const [lesson] = group.lessons;
    const isSure = isLearned(group) && this.#isWhole(row) && this.#isSeen(row, group);
    if (!lesson || !isSure) return undefined;
    const { recipe, url } = lesson;
    try {
      checkValues(recipe, values);
    } catch {
      return undefined;
    }
    const isFirst = !group.isTried;
    /** No other one is sent at the same time, so what the site says is about this one. */
    const isOnly = !this.#isTried;
    let isBlind = false;
    let refused = false;
    /** Then the page shows what goes along with this one, and that says more about the others too. */
    let isOther = false;
    const heard: Hears = (error) => {
      isOther = error instanceof OtherForm;
      // The first one shows if it works like this.
      refused = isOther || (!group.isTried && isPlainNo(error));
      if (!refused) hears(error);
    };
    const said = Object.fromEntries(this.#job.seen.map((name) => [name, row[name] ?? '']));
    const words = this.#wordsFor(row);
    const typed = this.#job.used.filter((name) => !this.#job.places.includes(name));
    const lands: Landing = {
      words,
      sent: typed.map((name) => row[name] ?? ''),
      same: sameIn(group.lessons),
      saysOf: (landed) => {
        const { url, isSeen, isThere, words: its } = landed;
        if (its) {
          isBlind = !saysNothingNew(group.lessons, its, this.#job.rows);
          return isBlind ? undefined : said;
        }
        const isKept = landed.isKept ?? (isSeen || isThere);
        isBlind = !isKept;
        const isSaid = isKept || (isSeen && isOnly && words.length > 0);
        // With no words to look for, it only led to the same place as the ones before.
        if (words.length === 0 && !isThere && landed.isKept === undefined) this.isGuess = true;
        if (!isSaid || !landsLike(group.lessons, { url, row: values })) return undefined;
        // When it leads back to where the form is, that says nothing new.
        return isBack(lesson, { url, row: values }) ? said : { answer: placeOf(url), ...said };
      },
    };
    const how = { isRow: true, hears: heard, lands };
    try {
      const ran = await runOne(this.#runner, {
        ...{ shortcut: recipe, where: recipe.site, url, values, how },
      });
      if (!refused) {
        group.isTried = true;
        this.#isTried = true;
        // On its page one can see if it worked, so that is where the others go.
        if (isFirst && (isBlind || ran.problems.length > 0))
          this.#stop('without one, nobody could tell if it worked');
        return ran;
      }
    } catch (error) {
      if (!refused) throw error;
    }
    if (isOther) return undefined;
    this.#stop('the site does not take it without one');
    return undefined;
  }
}

const aNew = (names: string) =>
  `the page makes up another ${names} each time. Did each row make something new, and change nothing that was there? Then --new makes it quick, and all of them get the same ${names}`;

const isLearned = ({ lessons, isOff }: Group) => lessons.length > 1 && !isOff;

/** For the others there is only what the site says, so that is what these show too. */
function tidy({ ran, said }: OnPage): void {
  if (said) ran.data = [said];
  if (ran.data?.some(({ values }) => Object.keys(values).length > 0)) ran.seen = [];
}

const OTHER_WORDS = 'the page sends it in other words than the table has';
const ALL_OF_IT =
  'it also sends what was there before, and that is not the same for the others. Did each row make something new, and change nothing that was there? Then --new makes it quick';

/** Then nothing was done. */
const isPlainNo = (error: Error): boolean =>
  error instanceof MatchaError && (error.code === 'LOGIN_EXPIRED' || !isForAll(error));

function madeOf(text: string, step?: Asking | Sending): Record<string, string> {
  try {
    return inShort(madeIn(JSON.parse(text), step?.body) ?? {});
  } catch {
    return {};
  }
}
