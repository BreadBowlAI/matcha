import {
  type Asking,
  type Automation,
  blanksOf,
  framed,
  groupsIn,
  isAsking,
  isItsOwn,
  listsIn,
  readAsking,
  readAutomation,
  siteCalled,
} from '@matcha/manifest';
import {
  finishAddress,
  type InputOf,
  inQuotes,
  key as keyName,
  MatchaError,
  type OutputOf,
  typed,
} from '@matcha/protocol';
import { forEach, type Hears, whichRows } from './each.ts';
import { namesIn } from './hide.ts';
import { type Leads, type Led, sayLed } from './led.ts';
import { checkNamed } from './names.ts';
import { NO_CHANGE, narrow, START_OF_PAGE, startOf, withoutRefs } from './outline.ts';
import type { Asked, DataAnswer, Only, OpenRoom, Room, Runner } from './ports.ts';
import { shareOf } from './share.ts';
import {
  ALL,
  checkBlanks,
  checkValues,
  PAGES,
  putsIn,
  QUESTIONS,
  readBlanks,
  rowsIn,
  runOne,
  type ShortcutOf,
  wholeAddress,
} from './shortcuts.ts';
import { dataOf, isForAll, Stuck, say, type Trail, Unsure, Walk } from './steps.ts';

type Ran = OutputOf<'run'>;
type Values = Record<string, string>;

/** How long each step may wait, when nobody says how long. */
const STEP_MS = 5_000;
/** An automation that asks for nothing for so long waits for nothing, or it runs in a circle. */
const IDLE_MS = 30_000;
const MOST_MS = 30 * 60_000;
const LOOK_MS = 250;
/** Of all that it asks for. Far more than any job has, so it must be a mistake. */
const MOST_ASKED = 10_000;
const MOST_TABS = 20;
/** Letters of a page that a program gets to look through. */
const MOST_SEEN = 200_000;
const MOST_NEWS = 5;
const MOST_SAID = 200;
const MOST_IN_NAME = 100;
const MOST_IN_PROBLEM = 2_000;
/** Letters of what it gives back, when nobody says how many. With more, programs that agents run in show only the start. */
const MOST_OF_VALUES = 20_000;
/** Of a table that it gives back. */
const MOST_CELLS = 1_000_000;

/** Everything that an `on(…)` can do on any site. Whatever else it is asked for is a shortcut of that site. */
const WORDS = {
  go: "go('/orders')",
  click: "click('Save')",
  fill: "fill('Title', 'Green tea')",
  press: "press('Enter')",
  see: "see('Saved')",
  has: "has('Next')",
  look: "look('Total')",
  get: "get('/api/orders', { id: 'items[].id' })",
  send: "send('POST /api/orders', { title: 'Tea' })",
  close: 'close()',
} as const;
type Word = keyof typeof WORDS;
const isWord = (word: string): word is Word => Object.hasOwn(WORDS, word);
/** The commands that do the same. Whoever has used those writes them here too. */
const SAME: Record<string, Word> = { open: 'go', type: 'fill', choose: 'fill', wait: 'see' };
/** What changes nothing, so that it can be done again. */
const READS: string[] = ['go', 'see', 'has', 'look', 'get', 'close'];

interface Parts {
  runner: Runner;
  room: Room;
  known: (address: string) => Promise<ShortcutOf[]>;
}

/** "matcha run orders.ts": a program that someone wrote. It can look, and then decide what to do. */
export async function runAutomation(
  parts: Parts,
  {
    code,
    tab: name,
    blanks,
    each,
    rows,
    ...how
  }: Omit<InputOf<'run'>, 'env' | 'why' | 'code'> & { code: string },
): Promise<Ran & { what: string }> {
  const whole = framed(code);
  const automation = readAutomation(await parts.room.plain(whole.code), whole.isBare);
  const given = automation.blanks.map((one) => one.name);
  const table = rowsIn(
    { name, blanks: given, takesAll: automation.takesAll, words: blanks },
    each,
    rows,
  );
  // All of them are looked at before the first one is done.
  const all = (table?.rows ?? [readBlanks(blanks)]).map((row) => {
    const values: Values = { ...(table?.given ?? {}), ...row };
    checkGiven(name, automation, values);
    return values;
  });
  // What is too much is only known with all of them.
  const max = table ? ALL : how.max;
  const automaton = new Automaton(parts, automation, { name, code, seconds: how.seconds, max });
  try {
    await automaton.start();
    if (!table) return automaton.about(await automaton.run(all[0] ?? {}));
    const { numbers } = table;
    const values = new Map(table.rows.map((row, at) => [row, all[at] ?? {}]));
    const said: string[] = [];
    const done = await forEach({
      ...{ rows: table.rows, numbers, unused: table.unused, names: [], isAsked: true },
      ...{ url: finishAddress(automation.sites[0] ?? ''), max: how.max },
      atOnce: () => (automaton.usesPages ? PAGES : QUESTIONS),
      run: async (row, hears, leads) => {
        const ran = await automaton.run(values.get(row) ?? {}, hears, leads);
        const which = whichRows([numbers[table.rows.indexOf(row)] ?? 0]);
        said.push(...(ran.said ?? []).map((line) => `${which}: ${line}`));
        // Only where the first one got stuck, someone wants to look.
        if (ran.tab && row !== table.rows[0]) await parts.runner.close(ran.tab).catch(() => {});
        return ran;
      },
    });
    return automaton.about({ ...done, said: said.slice(0, MOST_SAID) });
  } finally {
    await automaton.close();
  }
}

/** The way to type it: "matcha run orders.ts month=…". */
const usageOf = (name: string, { blanks }: Automation) =>
  ['matcha run', typed(name), ...blanks.map((one) => `${one.name}=…`)].join(' ');

function checkGiven(name: string, automation: Automation, values: Values): void {
  const wanted = automation.blanks.filter((one) => one.isNeeded).map((one) => one.name);
  const others = automation.blanks.map((one) => one.name);
  const had = automation.takesAll ? [...others, ...Object.keys(values)] : others;
  checkBlanks(name, { wanted, had, given: values, usage: usageOf(name, automation) });
  checkOpenly(Object.values(values));
}

/** What is hidden from agents is hidden from what they write, too. */
function checkOpenly(given: unknown): void {
  const text = JSON.stringify(given) ?? '';
  checkNamed(text);
  const [secret] = namesIn(text);
  if (secret) {
    const problem = `An automation can't use [secret: ${secret}]. Sign in to the site first, and then it is signed in there too.`;
    throw new MatchaError('BAD_INPUT', problem, { next: 'docs sign-in' });
  }
  // Half of a name may not go in either: two halves beside each other are a whole one.
  if (/\[(?:hidden|secret)\b/.test(text)) {
    throw new MatchaError('BAD_INPUT', "Part of that is hidden, so it can't go anywhere.");
  }
}

/** Why it ends before its code does. */
interface Stop {
  problem: string;
  line?: number | undefined;
  next?: string | undefined;
  /** Where that was. */
  place?: Place | undefined;
  error?: unknown;
}

/** What one `on(…)` stands for: a site, and a tab there once something has to be done on a page. */
interface Place {
  site: string;
  walk?: Walk | undefined;
  /** What was asked of it before. A tab can only do one thing after the other. */
  turn: Promise<unknown>;
  /** A shortcut has left its page there, and nobody has used that yet. */
  isLeft: boolean;
  lastAt: number;
}

/** Why nobody can tell if what was sent has worked. */
interface Doubt {
  problem: string;
}

/** One time that it runs. */
class Run {
  readonly places = new Map<number, Place>();
  readonly trail: Trail = { tabs: new Set(), from: '' };
  /** What it did, and how often. */
  readonly did = new Map<string, { times: number; changes: boolean }>();
  readonly notices = new Set<string>();
  /** Where it led after something was sent, without anything that shows that it was taken. */
  readonly led: Led[] = [];
  /** Something was sent to this site, and nobody can tell yet if it worked. */
  readonly doubts = new Map<string, Doubt>();
  readonly busy = new Set<Promise<unknown>>();
  readonly begun = Date.now();
  lastAt = Date.now();
  asked = 0;
  /** Where it was last. */
  line: number | undefined;
  /** What went wrong, by what was said about it. The code can go on after each of them, or end with it. */
  readonly wrong = new Map<string, Stop>();
  stop: Stop | undefined;
  /** What it got of a page that it asked for nothing of. */
  page: string | undefined;
  /** What its tabs are for. */
  readonly only: Only;
  #isEnding = false;
  readonly #stopped = Promise.withResolvers<void>();
  readonly stopped = this.#stopped.promise;

  constructor(sites: string[], wrote: string) {
    this.only = { sites, isStrict: true, wrote };
  }

  end(stop: Stop): void {
    this.stop ??= stop;
    this.#stopped.resolve();
  }

  /** For what has waited for its turn. It never begins once this is over, or is about to be. */
  async begin<T>(work: () => Promise<T>): Promise<T> {
    if (this.stop || this.#isEnding) throw new Error(OVER);
    try {
      return await work();
    } catch (error) {
      this.#isEnding ||= endsAll(error);
      throw error;
    }
  }

  /** A look clears up what was sent before it began, and not what was sent while it looked. */
  looksAt(site: string): () => void {
    const doubt = this.doubts.get(site);
    return () => {
      if (this.doubts.get(site) === doubt) this.doubts.delete(site);
    };
  }
}

const isKnown = (error: unknown) => error instanceof Stuck || error instanceof MatchaError;
/** What the code can't go on after, whatever it does about it. */
const endsAll = (error: unknown) =>
  !isKnown(error) || isForAll(error as Error) || (error as Error).message === TOO_MANY;

/** So many at the same time, and the others wait. */
function atOnce(count: number) {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (busy < count) busy += 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else busy -= 1;
    }
  };
}

interface How {
  name: string;
  code: string;
  seconds?: number | undefined;
  max?: number | undefined;
}

class Automaton {
  usesPages = false;
  readonly #parts: Parts;
  readonly #automation: Automation;
  readonly #how: How;
  readonly #runs: Run[] = [];
  readonly #did = new Map<string, number>();
  readonly #onPages = atOnce(PAGES);
  readonly #questions = atOnce(QUESTIONS);
  #room: OpenRoom | undefined;

  constructor(parts: Parts, automation: Automation, how: How) {
    this.#parts = parts;
    this.#automation = automation;
    this.#how = how;
  }

  async start(): Promise<void> {
    this.#room = await this.#parts.room.open(this.#automation.code, (asked) => this.#ask(asked));
  }

  async close(): Promise<void> {
    await this.#room?.close();
  }

  /** For the log. */
  about(ran: Ran): Ran & { what: string } {
    return { ...ran, what: counted(this.#did).join(', ') };
  }

  /** Does all of it once. */
  async run(values: Values, hears?: Hears, leads?: Leads): Promise<Ran> {
    const wrote = [this.#how.code, ...Object.values(values)].join('\n');
    const run = new Run(this.#automation.sites, wrote);
    this.#runs.push(run);
    const watching = setInterval(() => watch(run), LOOK_MS);
    const ended = this.#room?.run(values);
    try {
      await Promise.race([ended, run.stopped]);
      // What has begun is done to its end, so that nobody has to wonder about it.
      const isStopped = run.stop !== undefined;
      run.stop ??= { problem: OVER };
      while (run.busy.size > 0) await Promise.allSettled(run.busy);
      run.only.isOver = true;
      const result = isStopped ? undefined : await ended;
      const error = isStopped ? run.stop.error : undefined;
      if (error && !isKnown(error)) throw error;
      if (error instanceof Error) hears?.(error);
      leads?.(run.led.splice(0));
      return await this.#outcome(run, isStopped ? run.stop : undefined, result);
    } finally {
      clearInterval(watching);
      const { runner } = this.#parts;
      const kept = run.stop?.place?.walk?.tab;
      const others = [...run.trail.tabs].filter((tab) => tab !== kept);
      await Promise.all(others.map((tab) => runner.close(tab).catch(() => {})));
    }
  }

  /** What to say about it in the end. */
  async #outcome(
    run: Run,
    stop: Stop | undefined,
    ended: Awaited<ReturnType<OpenRoom['run']>> | undefined,
  ): Promise<Ran> {
    const [site = ''] = this.#automation.sites;
    const [doubt] = run.doubts.values();
    const unclear: Stop | undefined = doubt && { problem: `${doubt.problem} ${SHOWS}` };
    const why = stop ?? problemIn(ended, run) ?? unclear ?? tooMuchIn(ended);
    const did = counted(
      new Map([...run.did].map(([name, { times }]) => [name, times] as [string, number])),
    );
    const notices = [...sayLed(run.led), ...[...run.notices].slice(0, MOST_NEWS)];
    if (run.notices.size > MOST_NEWS) notices.push(`And ${run.notices.size - MOST_NEWS} more.`);
    const ran: Ran = {
      ...{ tab: '', url: finishAddress(site), title: '', hidden: [], notices },
      ...{ did, seen: [], problems: [], not_done: [], ...NO_CHANGE, left_out: 0 },
      said: ended?.said ?? [],
    };
    if (!why) {
      const gave = ended && 'gave' in ended ? dataIn(ended.gave, ran.url) : undefined;
      if (!gave) return ran;
      const values = inShort(gave.values, this.#how.max ?? MOST_OF_VALUES);
      return { ...ran, data: dataOf([{ ...gave, values }], this.#how.max) };
    }
    const { name } = this.#how;
    const where = why.line ? `${name}, line ${why.line}: ` : `${name}: `;
    const changes = [...run.did.values()].some((one) => one.changes);
    const again = changes
      ? ' It has done something before that, and would do that again. So finish this by hand, or leave out what is done.'
      : '';
    const problems = [{ name, problem: `${where}${why.problem}${again}` }];
    // Whoever takes over begins where it got stuck.
    why.place ??= [...run.places.values()]
      .filter((one) => one.walk?.tab)
      .toSorted((a, b) => b.lastAt - a.lastAt)[0];
    run.stop = why;
    const tab = why.place?.walk?.tab;
    const look = tab ? await this.#parts.runner.look(tab).catch(() => undefined) : undefined;
    const stuck = { ...ran, problems, ...(why.next && { next: why.next }) };
    if (!look) return stuck;
    const { lines, notices: more, ...info } = look;
    const { text: page, left_out } = startOf(lines, this.#how.max ?? START_OF_PAGE);
    return { ...stuck, ...info, page, left_out, notices: [...new Set([...notices, ...more])] };
  }

  /** The only way out of the room. What comes here can be anything, so nothing of it is believed. */
  async #ask(message: unknown): Promise<unknown> {
    const asked = askedFrom(message);
    const run = this.#runs[asked.run];
    if (!run || run.stop) throw new Error(OVER);
    run.asked += 1;
    run.lastAt = Date.now();
    const { line } = asked;
    run.line = line;
    let place: Place | undefined;
    const work = (async () => {
      if (run.asked > MOST_ASKED) throw tooMany();
      const { given } = asked;
      checkOpenly(given);
      const word = asked.word.slice(0, MOST_IN_NAME);
      place = placeOf(run, asked.at, this.#siteOf(asked.site));
      place.lastAt = Date.now();
      const known = isWord(word) ? word : await this.#sameAs(word, place.site);
      return known
        ? await this.#word(run, place, { word: known, given, line })
        : await this.#shortcut(run, place, { name: word, given });
    })();
    run.busy.add(work);
    try {
      return (await work) ?? null;
    } catch (error) {
      if (error instanceof Error && error.message === OVER) throw error;
      const { message, next } = error as MatchaError;
      const problem = isKnown(error)
        ? message.slice(0, MOST_IN_PROBLEM)
        : 'Something went wrong inside Matcha.';
      const stop = { problem, line, next, place, error };
      run.wrong.set(problem, stop);
      if (endsAll(error)) run.end(stop);
      throw new Error(problem);
    } finally {
      run.busy.delete(work);
      run.lastAt = Date.now();
    }
  }

  /** A shortcut can have such a name too, and then it is that one. */
  async #sameAs(word: string, site: string): Promise<Word | undefined> {
    const same = Object.hasOwn(SAME, word) ? SAME[word] : undefined;
    if (!same) return undefined;
    const all = await this.#parts.known(finishAddress(site));
    return all.some(({ name }) => name === word) ? undefined : same;
  }

  /** Only those at the top. So whoever reads that line knows where it can go. */
  #siteOf(name: string): string {
    const site = siteCalled(name);
    const { sites } = this.#automation;
    if (sites.some((one) => isItsOwn(one, finishAddress(site)))) return site;
    throw new MatchaError(
      'NOT_ALLOWED',
      `This automation is for ${sites.join(' and ')}, and not for ${site}. Is it meant to go there? Then name it at the top too.`,
    );
  }

  async #word(
    run: Run,
    place: Place,
    { word, given, line }: { word: Word; given: unknown[]; line: number | undefined },
  ): Promise<unknown> {
    const { site } = place;
    const url = finishAddress(site);
    const whole = (address: string) => wholeAddress(address, site, url);
    const { sites } = this.#automation;
    const ready = (step: Parameters<ReturnType<typeof putsIn>['ready']>[0]) =>
      putsIn({ site, values: {}, whole, sites }).ready(step, {});
    if (word === 'get' || word === 'send') {
      const step = ready(readAsking(codeOf(word, given), true));
      // Nobody needs a page for it, and it need not wait for one. So it goes alone.
      const walk = this.#walkAt(run, site, url);
      await this.#asking(run, async () => {
        if (word === 'send') checkNoDoubt(run, site);
        const looked = run.looksAt(site);
        await walk.take(step);
        if (word === 'get') looked();
        if (walk.doubt) run.doubts.set(site, { problem: walk.doubt.problem });
      });
      this.#count(run, `${site} ${word}`, word === 'send');
      hear(run, walk.notices);
      run.led.push(...walk.led);
      if (!isAsking(step)) return undefined;
      if (!step.isWhole) return resultOf(walk.data, [step.fields]);
      const [{ whole, there } = {}] = walk.data;
      // Data can be a text too, and nobody knows what stands in that.
      if (word === 'get' && there) run.page = String(whole);
      return whole;
    }
    return this.#inTurn(run, place, async () => {
      if (word === 'close') return this.#leave(run, place);
      if (word === 'has' || word === 'look') {
        const [text] = textsFrom(word, given, word === 'has' ? 1 : 0);
        const walk = opened(place);
        await walk.settle();
        place.isLeft = false;
        this.#count(run, `${site} ${word}`, false);
        const { runner } = this.#parts;
        if (word === 'has') return (await runner.wait(walk.tab, text ?? '', 0)).found;
        const { lines, url } = await runner.look(walk.tab);
        walk.url = url;
        walk.mustBeHere();
        const shown = narrow(lines, { find: text }).map(withoutRefs).join('\n');
        return shown.slice(0, MOST_SEEN);
      }
      const step = ready(stepOf(word, given));
      if (word === 'go') {
        await this.#makeRoom(run, place);
        place.walk ??= this.#walkAt(run, site, url);
      }
      const walk = word === 'go' ? (place.walk as Walk) : opened(place);
      place.isLeft = false;
      this.usesPages = true;
      // Nobody can know what comes next. After a field, that is mostly another one, or something that looks first.
      const looked = run.looksAt(site);
      const note = await walk.take(step, word === 'fill' ? step : undefined);
      this.#count(run, `${site} ${word}`, !READS.includes(word) && word !== 'fill');
      hear(run, walk.notices.splice(0));
      if (word === 'see' && walk.isOld) {
        const problem = `${inQuotes(say(step))} was there before the last press too, so it does not show that it worked.`;
        run.notices.add(line ? `Line ${line}: ${problem}` : problem);
      } else if (word === 'see') looked();
      if (word === 'click' && note?.includes(NOTHING)) {
        run.notices.add(`${line ? `Line ${line}: n` : 'N'}othing changed after ${say(step)}.`);
      }
      return step.do === 'see' ? linesWith(walk.seen.at(-1) ?? '', step.text) : undefined;
    });
  }

  async #shortcut(
    run: Run,
    place: Place,
    { name, given }: { name: string; given: unknown[] },
  ): Promise<unknown> {
    const { site } = place;
    const url = finishAddress(site);
    const all = await this.#parts.known(url);
    const shortcut = all.find((one) => one.name === name);
    if (!shortcut) throw noShortcut(site, name, all);
    const values = valuesIn(shortcut, given);
    const usage = callOf(shortcut);
    const wanted = blanksOf(shortcut);
    checkBlanks(name, { wanted, given: values, usage });
    checkValues(shortcut, values);
    const changes = shortcut.steps.some((step) => !READS.includes(step.do));
    const usesPage = shortcut.steps.some((step) => !isAsking(step));

    const work = async () => {
      if (shortcut.steps.some((step) => step.do === 'send')) checkNoDoubt(run, site);
      const looked = run.looksAt(site);
      let [error, data]: [Error | undefined, DataAnswer[]] = [undefined, []];
      if (usesPage) await this.#makeRoom(run, place);
      const ran = await runOne(this.#parts.runner, {
        ...{ shortcut, url, values, where: (usesPage && place.walk?.tab) || url },
        how: {
          ...{ seconds: this.#how.seconds, max: ALL, trail: run.trail, only: run.only },
          hears: (one) => {
            error = one;
          },
          gives: (all) => {
            data = all;
          },
          leads: (all) => run.led.push(...all),
        },
      });
      if (usesPage && ran.tab) {
        // It goes on from the page that this ends with.
        place.isLeft = place.walk === undefined;
        place.walk = this.#walkAt(run, site, ran.tab);
        place.walk.tab = ran.tab;
        place.walk.url = ran.url;
      }
      if (usesPage && !ran.tab) this.#forget(run, place);
      const [problem] = ran.problems;
      if (ran.did.length > 0) this.#count(run, `${site} ${name}`, changes);
      // Without an error, something was sent, and nobody knows if that worked.
      if (problem) throw error ?? new Unsure(problem.problem);
      hear(run, ran.notices);
      if (shortcut.steps.some((step) => step.do === 'get' || step.do === 'see')) looked();
      const fields = shortcut.steps.flatMap((step) => (isAsking(step) ? [step.fields] : []));
      return resultOf(data, fields, ran.seen.map(withoutRefs).join('\n'));
    };
    if (!usesPage) return this.#asking(run, work);
    this.usesPages = true;
    return this.#inTurn(run, place, work);
  }

  #walkAt(run: Run, site: string, where: string): Walk {
    const { seconds } = this.#how;
    return new Walk(this.#parts.runner, {
      ...{ where, site, trail: run.trail, only: run.only, max: MOST_SEEN },
      ...{ ms: seconds === undefined ? STEP_MS : seconds * 1000, givesUp: seconds === undefined },
    });
  }

  /** A few questions go out at the same time, and the others wait. */
  #asking<T>(run: Run, work: () => Promise<T>): Promise<T> {
    return this.#questions(() => run.begin(work));
  }

  /** What is asked of one tab is done in that order, and only a few tabs do something at the same time. */
  #inTurn<T>(run: Run, place: Place, work: () => Promise<T>): Promise<T> {
    const done = place.turn.then(() => this.#onPages(() => run.begin(work)));
    place.turn = done.catch(() => {});
    return done;
  }

  #count(run: Run, name: string, changes: boolean): void {
    const { times = 0 } = run.did.get(name) ?? {};
    run.did.set(name, { times: times + 1, changes });
    this.#did.set(name, (this.#did.get(name) ?? 0) + 1);
  }

  /** Nobody comes back to the pages that shortcuts have left, so those go first. */
  async #makeRoom(run: Run, place: Place): Promise<void> {
    if (place.walk?.tab || run.trail.tabs.size < MOST_TABS) return;
    const [left] = [...run.places.values()]
      .filter((one) => one.isLeft)
      .toSorted((a, b) => a.lastAt - b.lastAt);
    if (left) return this.#leave(run, left);
    const problem = `It has ${MOST_TABS} tabs open. Keep one for all of them, like const page = on('${place.site}') before the loop. Or end each with close().`;
    throw new MatchaError('BAD_INPUT', problem, { next: 'docs automations' });
  }

  async #leave(run: Run, place: Place): Promise<void> {
    const tabs = new Set([...(place.walk?.own ?? []), place.walk?.tab ?? '']);
    this.#forget(run, place);
    for (const tab of tabs) {
      run.trail.tabs.delete(tab);
      if (tab) await this.#parts.runner.close(tab).catch(() => {});
    }
  }

  #forget(run: Run, place: Place): void {
    if (place.walk) run.trail.tabs.delete(place.walk.tab);
    place.walk = undefined;
    place.isLeft = false;
  }
}

const OVER = 'This automation is over.';
const NOTHING = 'nothing changed';
const TOO_MANY = `It asked for more than ${MOST_ASKED} things, so this must be a mistake.`;
const tooMany = () => new MatchaError('BAD_INPUT', TOO_MANY);

function watch(run: Run): void {
  const now = Date.now();
  if (now - run.begun > MOST_MS) {
    run.end({ problem: `It took more than ${MOST_MS / 60_000} minutes.`, line: run.line });
  }
  if (run.busy.size > 0 || now - run.lastAt < IDLE_MS) return;
  const problem = `It did nothing for ${IDLE_MS / 1000} seconds. Does it wait for something that never comes, or run in a circle?`;
  run.end({ problem, line: run.line });
}

/** Only what the words of an automation can make. But its code can send a message that it wrote itself. */
function askedFrom(message: unknown): Asked {
  const asked = Object(message) as Asked;
  const { run, at, site, word, given, line } = asked;
  const isRight =
    [run, at, line ?? 0].every(Number.isSafeInteger) &&
    [site, word].every((one) => typeof one === 'string') &&
    Array.isArray(given);
  if (!isRight) throw new Error('Nothing here can do that.');
  return { run, at, site, word, given, line };
}

function placeOf(run: Run, at: number, site: string): Place {
  const known = run.places.get(at);
  if (known?.site === site) return known;
  const place: Place = { site, turn: Promise.resolve(), isLeft: false, lastAt: 0 };
  run.places.set(at, place);
  return place;
}

function opened(place: Place): Walk {
  if (place.walk?.tab) return place.walk;
  const { site } = place;
  const problem = `No page of ${site} is open here. Each on(…) has a tab of its own, so keep it in a name: const page = on('${site}'); await page.go('/…');`;
  throw new MatchaError('BAD_INPUT', problem, { next: 'docs automations' });
}

function checkNoDoubt(run: Run, site: string): void {
  const doubt = run.doubts.get(site);
  if (!doubt) return;
  const problem = `Nobody can tell yet if what was sent to ${site} before this worked.`;
  throw new Stuck(`${problem} ${doubt.problem} ${SHOWS}`);
}

const SHOWS =
  "So let the code look after a send like that: get(…) what shows it, or read it from that page with { read: { saved: '(.notice)' } }.";

/** A program wants just that. What is around it is for someone who reads. */
const linesWith = (seen: string, text: string) =>
  seen
    .split('\n')
    .filter((line) => line.toLowerCase().includes(text.toLowerCase()))
    .map((line) => withoutRefs(line).trim())
    .join('\n');

const hear = (run: Run, notices: string[]) => {
  for (const notice of notices) run.notices.add(notice);
};

const wrongUse = (word: Word) =>
  new MatchaError('BAD_INPUT', `Write it like: ${WORDS[word]}`, { next: 'docs automations' });

/** The texts that a word takes, and nothing else. */
function textsFrom(word: Word, given: unknown[], least: number, most = Math.max(1, least)) {
  const all = given.filter((one) => one !== null && one !== undefined);
  const isRight = all.every((one) => typeof one === 'string' && one.trim() !== '');
  if (!isRight || all.length < least || all.length > most) throw wrongUse(word);
  return all as string[];
}

function stepOf(word: 'go' | 'click' | 'fill' | 'press' | 'see', given: unknown[]) {
  if (word === 'fill') {
    const [name, value, ...others] = given;
    if (typeof value === 'object' || value === undefined || others.length > 0) throw wrongUse(word);
    const [called = ''] = textsFrom(word, [name], 1);
    const isOn = typeof value === 'boolean';
    return { do: 'set' as const, name: called, value: isOn ? onOrOff(value) : String(value) };
  }
  const [text = ''] = textsFrom(word, given, 1);
  if (word === 'go') return { do: 'go' as const, address: text };
  if (word === 'click') return { do: 'click' as const, name: text };
  if (word === 'see') return { do: 'see' as const, text };
  const key = keyName.safeParse(text);
  if (key.success) return { do: 'key' as const, key: key.data };
  throw new MatchaError('BAD_INPUT', `${inQuotes(text)}: ${key.error.issues[0]?.message}`);
}

const onOrOff = (value: boolean) => (value ? 'on' : 'off');

/** get(…) and send(…) say the same everywhere, so they are read by what reads them in a manifest. */
const codeOf = (word: 'get' | 'send', given: unknown[]) =>
  `${word}(${given.map((one) => inCode(one)).join(', ')})`;

const MARKS = ['form', 'parts', 'json', 'cookie', 'page'];
/** What the code has made with form(…) comes out of the room as { matcha: 'form', of: […] }. */
function inCode(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inCode).join(', ')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const { matcha, of, ...others } = value as { matcha?: unknown; of?: unknown };
  const isMark = MARKS.includes(String(matcha)) && Array.isArray(of);
  if (isMark && Object.keys(others).length === 0) return `${matcha}(${of.map(inCode).join(', ')})`;
  const all = Object.entries(value).map(([name, one]) => `${JSON.stringify(name)}: ${inCode(one)}`);
  return `{ ${all.join(', ')} }`;
}

/** invoices({ month: '2027-01' }) */
const callOf = (shortcut: ShortcutOf) => {
  const blanks = blanksOf(shortcut).map((blank) => `${blank}: …`);
  const called = /^[a-z]\w*$/i.test(shortcut.name) ? `.${shortcut.name}` : `['${shortcut.name}']`;
  const about = shortcut.about ? `\n${shortcut.about}` : '';
  return `on('${shortcut.site}')${called}(${blanks.length > 0 ? `{ ${blanks.join(', ')} }` : ''})${about}`;
};

function noShortcut(site: string, name: string, all: ShortcutOf[]): MatchaError {
  const has =
    all.length > 0
      ? `There is:${all.map((one) => `\n  ${callOf(one)}`).join('')}`
      : 'It has none yet.';
  const words = Object.keys(WORDS).join(', ');
  return new MatchaError(
    'NOT_FOUND',
    `${site} has no shortcut "${name}". ${has}\nWhat works on every site: ${words}.`,
    { next: 'docs automations' },
  );
}

function valuesIn(shortcut: ShortcutOf, [given = {}, ...others]: unknown[]): Values {
  const isGroup = typeof given === 'object' && given !== null && !Array.isArray(given);
  const all = Object.entries(isGroup ? given : {});
  const odd = all.find(([, value]) => typeof value === 'object');
  if (!isGroup || others.length > 0 || odd) {
    const why = odd ? `${odd[0]} has to be one value. ` : '';
    throw new MatchaError('BAD_INPUT', `${why}Write it like: ${callOf(shortcut)}`);
  }
  return Object.fromEntries(all.map(([name, value]) => [name, String(value)]));
}

const problemIn = (
  ended: Awaited<ReturnType<OpenRoom['run']>> | undefined,
  { wrong, page }: Run,
): Stop | undefined => {
  if (!ended || !('problem' in ended)) return undefined;
  const { problem, line } = ended;
  const known = wrong.get(problem);
  if (known) return { ...known, line: line ?? known.line };
  // Its own words can come from a site. On one line, nobody takes them for something that Matcha says.
  const own = problem.replaceAll(/\s*[\r\n\u2028\u2029]\s*/g, ' ');
  const its = page?.split('\n').map((one) => `> ${one}`);
  return { problem: its ? [own, A_TEXT, ...its].join('\n') : own, line };
};

const A_TEXT =
  'Without fields, get(…) gives all data as it is, but of a page only a text that says what it has:';

const counted = (all: Map<string, number>) =>
  [...all].map(([name, times]) => (times > 1 ? `${name} ×${times}` : name));

type Cell = string | number | boolean | null;

/**
 * What came back, as a program wants it: a list when all of it was in one, and else each thing by its name.
 * Numbers are numbers, because "9" is more than "10", and "false" is not false.
 */
function resultOf(data: DataAnswer[], fields: Asking['fields'][], seen = ''): unknown {
  const real =
    (answer: DataAnswer, list = '') =>
    (row: Record<string, string | null>) =>
      Object.fromEntries(
        Object.entries(row).map(([name, value]): [string, Cell] => [
          name,
          asKind(value, answer.kinds?.[`${list}${name}`]),
        ]),
      );
  const values = Object.assign({}, ...data.map((one) => real(one)(one.values)));
  const rows = data.flatMap((one) => one.rows.map(real(one)));
  const names = fields.flatMap((one) => [...groupsIn(one).lists.keys()]);
  const lists = Object.fromEntries(
    names.map((name) => [
      name,
      data.flatMap((one) => (one.lists?.[name] ?? []).map(real(one, `${name}.`))),
    ]),
  );
  const hasRows = fields.some((one) => listsIn(one).size > 0);
  if (hasRows && Object.keys({ ...values, ...lists }).length === 0) return rows;
  return { ...(seen && { seen }), ...lists, ...values, ...(hasRows && { rows }) };
}

function asKind(value: string | null, kind?: 'number' | 'boolean'): Cell {
  if (value === null || kind === undefined) return value;
  if (kind === 'boolean') return value === 'true' ? true : value === 'false' ? false : value;
  const number = Number(value);
  // What is hidden is a text, whatever it was before.
  return value.trim() !== '' && Number.isFinite(number) ? number : value;
}

const isFlat = (value: unknown) => typeof value !== 'object' || value === null;
const isGroup = (value: unknown): value is Record<string, unknown> =>
  !isFlat(value) && !Array.isArray(value);
const cellOf = (value: unknown) =>
  value === null || value === undefined
    ? null
    : typeof value === 'string'
      ? value
      : JSON.stringify(value);

/** What is far too long for whoever reads it. Each says at least how it begins. */
function inShort(values: DataAnswer['values'], most: number): DataAnswer['values'] {
  const share = shareOf(
    Object.values(values).map((value) => value ?? ''),
    most,
  );
  const all = Object.entries(values).map(([name, value]) => {
    const left = (value?.length ?? 0) - share;
    if (value === null || left <= 0) return [name, value];
    const more = `… (${left} more letters. Give back less, or use --max ${most + left})`;
    return [name, value.slice(0, share) + more];
  });
  return Object.fromEntries(all);
}

const allNames = (rows: unknown[]) => new Set(rows.filter(isGroup).flatMap(Object.keys));

/** Every row of a table has all of its names. So a few letters can be far more than fits in this computer. */
function tooMuchIn(ended: Awaited<ReturnType<OpenRoom['run']>> | undefined): Stop | undefined {
  const gave = ended && 'gave' in ended ? ended.gave : undefined;
  if (!Array.isArray(gave)) return undefined;
  const { size } = allNames(gave);
  if (gave.length * Math.max(1, size) <= MOST_CELLS) return undefined;
  const problem = `It gave back too much at once: ${gave.length} rows with ${size} names. All else is done.`;
  return { problem };
}

/** What the code gave back, as a table when it is one. */
function dataIn(
  gave: unknown,
  url: string,
): Pick<DataAnswer, 'url' | 'values' | 'rows'> | undefined {
  if (gave === null || gave === undefined || gave === '') return undefined;
  const rowOf = (one: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(one).map(([name, value]) => [name, cellOf(value)]));
  if (isGroup(gave)) return { url, values: rowOf(gave), rows: [] };
  if (!Array.isArray(gave)) return { url, values: { result: cellOf(gave) }, rows: [] };
  if (gave.length === 0) return { url, values: { result: 'nothing' }, rows: [] };
  const rows = gave.map((one) => (isGroup(one) ? rowOf(one) : { result: cellOf(one) }));
  // Not all of them have to say the same, and a table has one row of names.
  const none = Object.fromEntries([...allNames(rows)].map((name) => [name, null]));
  return { url, values: {}, rows: rows.map((row) => ({ ...none, ...row })) };
}
