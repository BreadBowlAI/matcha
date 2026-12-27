import { type Asking, blanksIn, type Doing, isItsOwn } from '@matcha/manifest';
import {
  type Action,
  type ForPage,
  type InputOf,
  key,
  MatchaError,
  type OutputOf,
  parseAddress,
} from '@matcha/protocol';
import { BOT_CHECK, isBotCheck } from './bots.ts';
import { namesIn } from './hide.ts';
import { checkNamed, isRef, isTab, type Use } from './names.ts';
import {
  brief,
  compare,
  fitting,
  NO_CHANGE,
  narrow,
  START_OF_PAGE,
  startOf,
  withoutRefs,
} from './outline.ts';
import type { Change, DataAnswer, Kind, Look, Runner, Target } from './ports.ts';

/** One word after "do", and what it asks for. */
type Step = Doing | { do: 'give'; name: string; file: ForPage };

const MOST_CHOICES = 8;
/** A page can draw a button again between finding it and pressing it. */
const TRIES = 3;
const LOOK_AGAIN_MS = 300;

/**
 * `Login` presses, `Username=ada` fills in, `file:Resume=cv.pdf` gives a file, `key:Enter` presses a
 * key, `go:/cart` goes to another page, and `see:Total` reads. The files come beside the words, in the
 * same order.
 */
export function readSteps(words: string[], given: ForPage[] = []): Step[] {
  const files = [...given];
  const steps = words.map((word): Step => {
    const [, kind, rest = ''] = /^(key|see|file|go):(.*)$/s.exec(word) ?? [];
    if (kind === 'see' && rest.trim()) return { do: 'see', text: rest.trim() };
    if (kind === 'go' && rest.trim()) return { do: 'go', address: rest.trim() };
    if (kind === 'file') {
      const name = rest.slice(0, Math.max(0, rest.indexOf('='))).trim();
      if (!name) {
        throw new MatchaError('BAD_INPUT', `"${word}" should be like file:Resume=cv.pdf.`);
      }
      const file = files.shift();
      if (file) return { do: 'give', name, file };
      throw new MatchaError('BAD_INPUT', `The file for "${word}" is missing.`);
    }
    if (kind) {
      if (kind !== 'key') throw new MatchaError('BAD_INPUT', `Nothing comes after "${word}".`);
      const parsed = key.safeParse(rest);
      if (parsed.success) return { do: 'key', key: parsed.data };
      throw new MatchaError('BAD_INPUT', `${word}: ${parsed.error.issues[0]?.message}`);
    }
    const at = word.indexOf('=');
    const name = (at < 0 ? word : word.slice(0, at)).trim();
    if (!name) throw new MatchaError('BAD_INPUT', `"${word}" does not say what to use.`);
    if (at < 0) return { do: 'click', name };
    const value = word.slice(at + 1);
    checkNamed(value);
    const [secret] = namesIn(value);
    if (secret) {
      throw new MatchaError('BAD_INPUT', '"do" does not put in secrets, but "sign-in" does.', {
        next: `sign-in ${secret}`,
      });
    }
    return { do: 'set', name, value };
  });
  if (files.length > 0) {
    throw new MatchaError('BAD_INPUT', 'There are more files than steps that start with "file:".');
  }
  return steps;
}

/** Never the value: it could be a password. And what is behind a "?" can be a search. */
function say(step: Step): string {
  if (step.do === 'key') return step.key;
  if (step.do === 'see') return `see:${step.text}`;
  const isPlace = step.do === 'go' || step.do === 'get';
  return isPlace ? `${step.do}:${step.address.replace(/[?#].*/s, '')}` : step.name;
}

/** What someone would type for it after "do". */
function wordOf(step: Step): string {
  if (step.do === 'go' || step.do === 'get') return `${step.do}:${step.address}`;
  if (step.do === 'key') return `key:${step.key}`;
  if (step.do === 'give') return `file:${step.name}=${step.file.name}`;
  return step.do === 'set' ? `${step.name}=${step.value}` : say(step);
}

/** Neither a tab nor an address is a mistake that is better heard before anything is opened. */
export function checkPlace(where: string): void {
  if (isTab(where) || parseAddress(where)?.host || /[.:/]/.test(where)) return;
  throw new MatchaError('BAD_INPUT', `${where} is not a tab or an address.`, { next: 'status' });
}

export class Stuck extends Error {}

/** Says why something was not found, in a way that helps to say it better. */
function notFound(name: string, use: Use, found: Exclude<Target, { ref: string }>): Stuck {
  const listed = (all: string[]) => all.map((one) => JSON.stringify(one)).join(', ');
  if ('off' in found) {
    return new Stuck(
      `"${name}" is there, but it can't be used right now. Maybe something else has to be filled in first.`,
    );
  }
  if ('many' in found) {
    const { length } = found.many;
    const more = length > MOST_CHOICES ? ', and more' : '';
    return new Stuck(
      `${length} things here are called "${name}". Say which one: ${listed(found.many.slice(0, MOST_CHOICES))}${more}.`,
    );
  }
  if (found.elsewhere) {
    return new Stuck(
      `Nothing called "${name}" is here. There is only ${JSON.stringify(found.elsewhere)}, and that is another one.`,
    );
  }
  if (found.words) {
    return new Stuck(
      `"${name}" is only words here, not a button. If it can be pressed anyway, call it ${found.words}.`,
    );
  }
  if (found.choices) {
    const all = listed(found.choices.slice(0, MOST_CHOICES));
    return new Stuck(`"${name}" is a group, and that is not one of its choices. It has: ${all}.`);
  }
  const what = use === 'set' ? 'No field here is' : 'Nothing to press here is';
  const close = found.close.length > 0 ? ` These come close: ${listed(found.close)}.` : '';
  return new Stuck(`${what} called "${name}".${close}`);
}

export async function findIt(runner: Runner, tab: string, name: string, use: Use, ms: number) {
  const found = await runner.find(tab, name, use, ms);
  if ('ref' in found) return found;
  throw notFound(name, use, found);
}

/** What holds a value: a field, a list, or one of a group. */
interface Holder {
  ref: string;
  is: Kind;
  as?: string | undefined;
  /** It is the value itself, like the button for Large in a group called Size. */
  isPick: boolean;
}

/**
 * Finds what holds a value. "Size=Large" can also be a group called Size with a button for Large.
 * With `isList` someone says that it opens a list, and then it can be any button.
 */
async function holderOf(
  runner: Runner,
  tab: string,
  [name, value]: [name: string, value: string],
  { ms = 0, isList = false } = {},
): Promise<Holder> {
  for (const end = Date.now() + ms; ; ) {
    const pick = await runner.find(tab, `${name} > ${value}`, 'set', 0);
    if ('ref' in pick && ['on', 'off'].includes(pick.is)) return { ...pick, isPick: true };
    const left = end - Date.now();
    const found = await runner.find(tab, name, 'set', Math.max(0, Math.min(LOOK_AGAIN_MS, left)));
    if ('ref' in found) return { ...found, isPick: false };
    const isLast = left <= LOOK_AGAIN_MS || found.isStill;
    // Many sites make a drop-down out of a button. Pressing any other button would be a guess.
    const opens = await runner.find(tab, name, 'click', 0);
    if ('ref' in opens && (isList || opens.is === 'menu')) return { ...opens, isPick: false };
    if (!isLast && !('many' in found)) continue;
    if (!('ref' in opens)) throw notFound(name, 'set', found);
    throw new Stuck(
      `"${name}" is something to press, not a field. If it opens a list, take two steps: ${JSON.stringify(name)} ${JSON.stringify(value)}.`,
    );
  }
}

/** Errors call things by their ref. Whoever used a name never saw that one. */
async function sayingName<T>(name: string, ref: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof MatchaError) || isRef(name)) throw error;
    const { code, next, cause } = error;
    const message = error.message.replaceAll(new RegExp(`\\b${ref}\\b`, 'g'), JSON.stringify(name));
    throw new MatchaError(code, message, { next, cause });
  }
}

/** One action, on something that has a ref or a name. */
export async function act(
  runner: Runner,
  tab: string,
  action: Action,
  more: Parameters<Runner['act']>[2] = {},
): Promise<Change> {
  if (!('ref' in action) || isRef(action.ref)) return runner.act(tab, action, more);
  const { ref: name } = action;
  try {
    if (action.do !== 'choose') {
      const { ref } = await findIt(runner, tab, name, action.do === 'click' ? 'click' : 'set', 0);
      return await sayingName(name, ref, () => runner.act(tab, { ...action, ref }, more));
    }
    const { ref, is, isPick } = await holderOf(runner, tab, [name, action.option], {
      isList: true,
    });
    if (!isPick) {
      return await sayingName(name, ref, () => runner.act(tab, { ...action, ref }, more));
    }
    if (is === 'off') return await runner.act(tab, { do: 'click', ref }, more);
    const { lines: _, ...same } = await runner.look(tab);
    return { ...same, added: [], gone: [], now: [] };
  } catch (error) {
    if (!(error instanceof Stuck)) throw error;
    throw new MatchaError('NOT_FOUND', error.message, { next: `look ${tab}` });
  }
}

/** Something to look at, which does not have to be something to press. */
export async function seenAs(runner: Runner, tab: string, name: string): Promise<string> {
  const found = await runner.find(tab, name, 'click', 0);
  const ref = 'ref' in found ? found.ref : 'words' in found ? found.words : undefined;
  if (ref) return ref;
  const { message } = notFound(name, 'click', found as Exclude<Target, { ref: string }>);
  throw new MatchaError('NOT_FOUND', message, { next: `look ${tab}` });
}

interface Way {
  /** A tab, or an address to open. */
  where: string;
  ms: number;
  max?: number | undefined;
  /** It goes no further once it is somewhere else. */
  site?: string | undefined;
}

/** Does steps one after the other, and stops at the first that does not work. */
class Walk {
  readonly seen: string[] = [];
  readonly notices: string[] = [];
  readonly data: DataAnswer[] = [];
  /** The page before the first step on it. Not every step needs one. */
  before: Look | undefined;
  /** It went to another page on the way. */
  isElsewhere = false;
  /** The tabs that it has for itself, when it was given an address. */
  readonly own = new Set<string>();
  /** Not all of what a step should show did fit. */
  isCut = false;
  /** The last thing to see was on the page before the last press too, so it proves nothing. */
  isOld = false;
  /** Where it is. A click can open another tab, and then the next step is for that one. */
  tab = '';
  url = '';
  readonly #runner: Runner;
  readonly #way: Way;
  readonly #ms: number;
  readonly #max: number;
  /** What was asked for already, in the order of the steps. */
  readonly #asked: Promise<DataAnswer>[] = [];
  #isQuick = false;
  /** Lines that were there before the last press, and those that nobody saw before it. */
  readonly #old = new Set<string>();
  #new: string[] = [];

  constructor(runner: Runner, way: Way) {
    this.#runner = runner;
    this.#way = way;
    this.#ms = way.ms;
    this.#max = way.max ?? START_OF_PAGE;
  }

  /** What was read on the way, by name. The last one counts. */
  get read(): Read {
    return Object.assign({}, ...this.data.map(({ values }) => values));
  }

  async #start(address = this.#way.where): Promise<void> {
    const look = isTab(address)
      ? await this.#runner.look(address)
      : await this.#runner.open(address);
    this.before = look;
    this.tab = look.tab;
    if (!isTab(address)) this.own.add(look.tab);
    this.url = look.url;
    this.#new = look.lines;
    this.notices.push(...look.notices);
    if (look.notices.includes(BOT_CHECK)) throw new Stuck(BOT_CHECK);
  }

  /** Asks for data that a later step wants. It changes nothing, so it need not wait for its turn. */
  ask(step: Asking): void {
    const { do: _, ...wanted } = step;
    const answer = this.#runner.get(wanted);
    // A problem with it counts when its turn comes.
    answer.catch(() => {});
    this.#asked.push(answer);
  }

  /** Says what is good to know: another name that the page has for it, or that nothing happened. */
  async take(step: Step, next?: Step): Promise<string | undefined> {
    if (step.do === 'get') return this.#get(step);
    const { where, site } = this.#way;
    if (!this.before) {
      // No need to see the front page of a site before going to another one there.
      if (site && step.do === 'go' && !isTab(where)) {
        this.isElsewhere = true;
        await this.#start(step.address);
        return undefined;
      }
      await this.#start();
    }
    if (site && step.do !== 'go' && !isItsOwn(site, this.url)) {
      const { host } = new URL(this.url);
      throw new Stuck(`This is ${host || 'an empty page'} now, and the shortcut is for ${site}.`);
    }
    // The next step waits for what it needs. But what is read next could still be the old answer.
    this.#isQuick = next !== undefined && next.do !== 'see' && next.do !== 'get';
    if (step.do === 'click') return this.#click(step.name);
    if (step.do === 'go') return this.#go(step.address);
    if (step.do === 'set') return this.#set(step.name, step.value);
    if (step.do === 'give') await this.#give(step.name, step.file);
    else if (step.do === 'key') await this.#act(step.key, { do: 'press', key: step.key });
    else return this.#see(step.text);
    return undefined;
  }

  async #act(name: string, action: Action): Promise<boolean> {
    const more = { quick: this.#isQuick && action.do === 'type', ms: this.#ms };
    const act = () => this.#runner.act(this.tab, action, more);
    return this.#follow('ref' in action ? await sayingName(name, action.ref, act) : await act());
  }

  async #go(address: string): Promise<undefined> {
    const { url, notices, lines } = await this.#runner.go(this.tab, address);
    this.isElsewhere = true;
    // Another page is not proof of anything. It only shows how things are.
    this.#old.clear();
    this.#new = lines;
    this.url = url;
    this.notices.push(...notices);
    if (notices.includes(BOT_CHECK)) throw new Stuck(BOT_CHECK);
  }

  async #get(step: Asking): Promise<undefined> {
    if (this.#asked.length === 0) this.ask(step);
    const answer = (await this.#asked.shift()) as DataAnswer;
    checkAnswer(answer, Object.keys(step.fields).length);
    this.data.push(answer);
    this.notices.push(...Object.values(answer.missing));
  }

  /** Says if anything on the page is different now. */
  #follow(change: Change): boolean {
    const from = this.url;
    for (const line of this.#new) this.#old.add(plain(line));
    this.#new = change.lines ?? change.now;
    this.url = change.url;
    this.isElsewhere ||= change.lines !== undefined;
    if (change.lines) this.tab = change.tab;
    if (this.own.size > 0) this.own.add(this.tab);
    this.notices.push(...change.notices);
    // A filter is often only in the address, like "#/active".
    const isElsewhere = change.lines !== undefined || change.url !== from;
    return isElsewhere || change.now.length + change.gone.length > 0;
  }

  async #give(name: string, file: ForPage): Promise<void> {
    const give = async () => this.#follow(await this.#runner.upload(this.tab, name, [file]));
    try {
      await give();
    } catch (error) {
      if (!(error instanceof MatchaError && error.code === 'NOT_FOUND')) throw error;
      // It may still be on its way.
      await this.#runner.wait(this.tab, name, this.#ms);
      await give();
    }
  }

  async #see(text: string): Promise<string | undefined> {
    const { found } = await this.#runner.wait(this.tab, text, this.#ms);
    if (!found) throw new Stuck(`"${text}" did not show up.`);
    const { lines } = await this.#runner.look(this.tab);
    const has = (line: string) => line.toLowerCase().includes(text.toLowerCase());
    const shown = lines.map(plain).filter(has);
    this.isOld = shown.length > 0 && shown.every((line) => this.#old.has(line));
    this.#new.push(...lines);
    const part = fitting(narrow(lines, { find: text }), this.#max);
    this.seen.push(part.text);
    if (part.left_out > 0) {
      this.isCut = true;
      this.notices.push(
        `There is more with "${text}" than fits here: ${part.left_out} letters are left out. "look" with --find shows them, and --max shows more next time.`,
      );
    }
    return this.isOld ? 'it was there before the last press too' : undefined;
  }

  #click(name: string): Promise<string | undefined> {
    return this.#fresh(async () => {
      const { ref, as } = await findIt(this.#runner, this.tab, name, 'click', this.#ms);
      const isChanged = await this.#act(name, { do: 'click', ref });
      const notes = [as && `${JSON.stringify(as)} here`, !isChanged && 'nothing changed'];
      return notes.filter(Boolean).join(', ');
    });
  }

  #set(name: string, value: string): Promise<string | undefined> {
    return this.#fresh(async () => {
      const ms = this.#ms;
      const { ref, is, isPick, as } = await holderOf(this.#runner, this.tab, [name, value], { ms });
      if (isPick) {
        if (is === 'off') await this.#act(name, { do: 'click', ref });
      } else if (is === 'on' || is === 'off') {
        if (value !== 'on' && value !== 'off') throw new Stuck(`"${name}" can only be on or off.`);
        if (value !== is) await this.#act(name, { do: 'click', ref });
      } else if (is === 'field') {
        await this.#act(name, { do: 'type', ref, text: value, enter: false });
      } else await this.#act(name, { do: 'choose', ref, option: value });
      return as && `${JSON.stringify(as)} here`;
    });
  }

  async #fresh<T>(work: () => Promise<T>): Promise<T> {
    for (let tries = 1; ; tries++) {
      try {
        return await work();
      } catch (error) {
        const isStale = error instanceof MatchaError && error.code === 'REF_STALE';
        if (!isStale || tries === TRIES) throw error;
      }
    }
  }
}

const plain = (line: string) => withoutRefs(line).replace(/^\s*\+?\s*/, '');

const REST_OF_PAGE = 2000;
/** Short lines are what others belong to, like "table". Those stay. */
const isLong = (line: string) => line.trim().length > 40;

/** "matcha do": a whole form, or a whole order, in one command. */
export async function doSteps(
  runner: Runner,
  { tab, steps: words, files, ...how }: Omit<InputOf<'do'>, 'env' | 'why'>,
): Promise<OutputOf<'do'> & { what: string }> {
  const steps = readSteps(words, files);
  checkPlace(tab);
  const done = await take(runner, { tab, steps, ...how });
  return { ...done, what: done.did.join(', ') };
}

/** Why this is not what was asked for. */
function checkAnswer({ url, status, instead, missing }: DataAnswer, fields: number): void {
  const { host } = new URL(url);
  const said = instead ? ` It says: ${instead}` : '';
  if (instead && isBotCheck(instead)) throw new MatchaError('NOT_ALLOWED', BOT_CHECK);
  if (status === 401) {
    const problem = `${host} wants a login for this.${said}`;
    throw new MatchaError('LOGIN_EXPIRED', problem, { next: 'secrets' });
  }
  const problem =
    status === 429
      ? `${host} had too many questions. Wait a while.${said}`
      : status >= 400
        ? `${host} answered ${status}.${said}`
        : instead !== undefined
          ? `${host} did not answer with data.${said}`
          : Object.keys(missing).length === fields
            ? `Nothing was where it should be. ${Object.values(missing).join(' ')}`
            : undefined;
  if (problem) throw new MatchaError('SITE_CHANGED', problem);
}

type Read = Record<string, string | null>;
interface Taking<S extends Step> extends Omit<Way, 'where' | 'ms'> {
  tab: string;
  steps: S[];
  seconds: number;
  /** Puts in what is known by now, also from what a step before it read. */
  fill?: (step: S, read: Read) => S;
  /** The same for a step that is next. Throws when something is not known. */
  ready?: (step: S, read: Read) => S;
  /** With the answer in hand, nobody needs the tab that was opened for it. */
  isTidy?: boolean;
}

export async function take<S extends Step>(
  runner: Runner,
  { tab: where, steps, seconds, max, site, fill = same, ready = same, isTidy }: Taking<S>,
): Promise<OutputOf<'run'>> {
  const walk = new Walk(runner, { where, ms: seconds * 1000, max, site });
  const did: string[] = [];
  let problem: { problem: string; next?: string | undefined } | undefined;
  let asked = 0;
  for (const [at, one] of steps.entries()) {
    try {
      const step = ready(one, walk.read);
      if (at >= asked) {
        const group = togetherFrom(steps, at);
        asked = at + group.length;
        for (const step of group.length > 1 ? group : [])
          walk.ask(ready(step, walk.read) as Asking);
      }
      const note = await walk.take(step, steps[at + 1]);
      did.push(note ? `${say(step)} (${note})` : say(step));
    } catch (error) {
      if (!(error instanceof Stuck || error instanceof MatchaError)) throw error;
      // Then there is nothing to show either.
      if (error instanceof MatchaError && !walk.before && did.length === 0) throw error;
      problem = {
        problem: error.message,
        next: error instanceof MatchaError ? error.next : undefined,
      };
      break;
    }
  }

  const { before } = walk;
  const data = dataOf(walk.data, max);
  const left = steps.slice(did.length).map((step) => fill(step, walk.read));
  const [failed] = left;
  const ended = {
    ...{ did, ...(data.length > 0 && { data }) },
    problems: problem && failed ? [{ name: say(failed), problem: problem.problem }] : [],
    not_done: left.map(wordOf),
    ...(problem?.next && { next: problem.next }),
  };
  const last = steps.at(-1)?.do;
  const isProven = last === 'see' && !walk.isCut && !walk.isOld;
  const isAnswered = !problem && (last === 'get' || isProven);
  if (!before || (isTidy && isAnswered && walk.own.size > 0)) {
    // It ends with an answer. One that ends with a press leads somewhere, and that stays open.
    await Promise.all([...walk.own].map((tab) => runner.close(tab).catch(() => {})));
    const url = before ? walk.url : (walk.data.at(-1)?.url ?? '');
    const nothing = { tab: '', url, title: '', hidden: [], ...NO_CHANGE, left_out: 0 };
    const seen = walk.seen.map(withoutRefs);
    return { ...nothing, seen, notices: [...new Set(walk.notices)], ...ended };
  }
  const after = await runner.look(walk.tab).catch(() => undefined);
  const { lines = [], ...info } = after ?? { ...before, lines: [], hidden: [], notices: [] };
  const change = compare(before.lines, lines);
  const isNew = !isTab(where) || walk.isElsewhere || problem !== undefined;
  const said = new Set(walk.seen.flatMap((part) => part.split('\n')).filter(isLong));
  const page = startOf(
    lines.flatMap((line, at) => {
      if (!said.has(line)) return [line];
      // Not twice. But nobody should think that nothing is there.
      return said.has(lines[at - 1] ?? '') ? [] : [line.replace(/\S.*/s, '(shown above)')];
    }),
    // Whoever says what they want to see needs little of the rest.
    max ?? (said.size > 0 && !problem ? REST_OF_PAGE : START_OF_PAGE),
  );
  const part = brief(change);
  const text = isNew ? page.text : part.now;
  const shown = new Set(text.split('\n').map((line) => line.replace(/^\+/, '').trim()));
  const isShown = (part: string) => part.split('\n').every((line) => shown.has(line.trim()));
  return {
    ...info,
    notices: [...new Set([...walk.notices, ...info.notices])],
    // Not twice.
    seen: walk.seen.filter((part) => !isShown(part)),
    ...(isNew ? { page: page.text, left_out: page.left_out, ...NO_CHANGE } : part),
    ...ended,
  };
}

const same = <T>(one: T): T => one;

/** The questions from here on that need nothing from each other. All of them are asked at once. */
function togetherFrom<S extends Step>(steps: S[], from: number): S[] {
  const read = new Set<string>();
  const group: S[] = [];
  for (const step of steps.slice(from)) {
    if (step.do !== 'get' || blanksIn(step).some((name) => read.has(name))) break;
    for (const name of Object.keys(step.fields)) read.add(name);
    group.push(step);
  }
  return group;
}

/** Whole rows, as many as fit. */
function dataOf(all: DataAnswer[], max = START_OF_PAGE): NonNullable<OutputOf<'run'>['data']> {
  let left = max;
  return all.map(({ url, values, rows }) => {
    const size = (row: Record<string, string | null>) => JSON.stringify(row).length;
    left -= size(values);
    const end = rows.findIndex((row) => {
      left -= size(row);
      return left < 0;
    });
    // One row always, or nobody could tell what is in there.
    const shown = end < 0 ? rows : rows.slice(0, Math.max(1, end));
    const isShort = rows.length > shown.length;
    return {
      ...{ url, values, ...(rows.length > 0 && { rows: shown }) },
      left_out: isShort ? rows.length - shown.length : 0,
    };
  });
}
