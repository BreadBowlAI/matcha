import {
  type Asking,
  blanksIn,
  type Doing,
  isAsking,
  isItsOwn,
  listsIn,
  readAsking,
  type Sending,
  textsAlong,
  wantedIn,
} from '@matcha/manifest';
import {
  type Action,
  type ForPage,
  inQuotes,
  key,
  MatchaError,
  type OutputOf,
  type Point,
  parseAddress,
  pointIn,
} from '@matcha/protocol';
import { askAtCheck, BOT_CHECK, isBotCheck, sayable, saysBotCheck } from './bots.ts';
import { namesIn } from './hide.ts';
import { type Leads, type Led, ledTo, sayLed } from './led.ts';
import { checkNamed, isRef, isTab, pickFrom, type Use } from './names.ts';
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
import {
  type Change,
  type DataAnswer,
  type Kind,
  type Landed,
  type Look,
  NO_PASSKEY,
  type Only,
  type Runner,
  type SendAnswer,
  type Target,
} from './ports.ts';

/** One word after "do", and what it asks for. */
export type Step =
  Doing | { do: 'give'; name: string; file: ForPage } | { do: 'drag'; along: string[] };

/** Whose account the steps are about. */
export interface Login {
  /** What it is called in the vault. */
  name: string;
  email?: string | undefined;
  username?: string | undefined;
  /** What the site sent in an email. */
  sent?: string | undefined;
  /** The command that goes on when someone has read that email. */
  next: (tab: string) => string;
}

const MOST_CHOICES = 8;
/** More than that at once is a job for the site's own search, and not for us. */
const MOST_EACH = 50;
/** As many as a browser asks one site at the same time. */
const AT_ONCE = 6;
/** By the rules of the web, that is how a site says that there was nothing to change. */
const NOT_CHANGED = 304;
/** A page can draw a button again between finding it and pressing it. */
const TRIES = 3;
const LOOK_AGAIN_MS = 300;
const CLOSING_MS = 2_000;
/** How long a step waits when nobody says how long. */
const STEP_SECONDS = 5;

/**
 * These say how a thing should be, so they can be said again when the page changes it. All else is done once
 * and can't be taken back, also to give a file: many sites send it right away.
 */
const isField = (step: Step): boolean => step.do === 'set' || step.do === 'own';

/**
 * `Login` presses, `Username=ada` fills in, `file:Resume=cv.pdf` gives a file, `key:Enter` presses a
 * key, `drag:Card=Done` drags, `go:/cart` goes to another page, and `see:Total` reads. What asks the site itself
 * needs more than a word, so that is the same code as in a manifest: `send('PUT /tea/1', { price: 4 })`. The files
 * come beside the words, in the same order.
 */
export function readSteps(words: string[], given: ForPage[] = []): Step[] {
  const files = [...given];
  const steps = words.map((word): Step => {
    if (/^(?:get|send)\(/.test(word)) return readAsking(word);
    if (/^(?:get|send):/.test(word)) throw new MatchaError('BAD_INPUT', ...askingLike(word));
    const [, kind, rest = ''] = /^(key|see|file|go|drag):(.*)$/s.exec(word) ?? [];
    if (kind === 'see' && rest.trim()) return { do: 'see', text: rest.trim() };
    if (kind === 'go' && rest.trim()) return { do: 'go', address: rest.trim() };
    if (kind === 'drag') {
      const along = rest.split('=').map((one) => one.trim());
      if (along.length > 1 && along.every(Boolean)) return { do: 'drag', along };
      throw new MatchaError('BAD_INPUT', `"${word}" should be like drag:Card=Done.`);
    }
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
    if (secret && !secretIn(value)) {
      throw new MatchaError(
        'BAD_INPUT',
        `A secret goes in a field by itself, like "${name}=[secret: ${secret}]".`,
      );
    }
    return { do: 'set', name, value };
  });
  if (files.length > 0) {
    throw new MatchaError('BAD_INPUT', 'There are more files than steps that start with "file:".');
  }
  return steps;
}

/** That is how Matcha says shortly what it did. To do it, it has to be known what goes along. */
const askingLike = (word: string) =>
  [
    `"${word}" does not say all of it. ${
      word.startsWith('get')
        ? "Write it like: get('/api/teas/{id}', { price: 'price' })"
        : "Write it like: send('PUT /api/teas/{id}', { price: '{price}' })"
    }`,
    { next: word.startsWith('get') ? 'docs data' : 'docs send' },
  ] as const;

/** Its name, when this is a secret and nothing else. */
const secretIn = (value: string): string | undefined => {
  const [name] = namesIn(value);
  return value === `[secret: ${name}]` ? name : undefined;
};

/** Never the value: it could be a password. And what is behind a "?" can be a search. */
export function say(step: Step): string {
  if (step.do === 'maybe') return step.steps.map(say).join(' and ');
  if (step.do === 'via') return `via:${step.site}`;
  if (step.do === 'key') return step.key;
  if (step.do === 'see') return `see:${step.text}`;
  if (step.do === 'drag') return `drag:${step.along.join('=')}`;
  if (!('address' in step)) return step.name;
  const { address } = step;
  return wordOf({ ...step, address: address.replace(/[?#].*/s, '') });
}

/** What someone would type for it after "do". */
function wordsOf(step: Step, login?: Login): string[] {
  if (step.do === 'maybe') return step.steps.flatMap((one) => wordsOf(one, login));
  return [wordOf(step, login)];
}

function wordOf(step: Exclude<Step, { do: 'maybe' }>, login?: Login): string {
  if (step.do === 'own') {
    const { name, what } = step;
    if (what === 'email' || what === 'username') return `${name}=${login?.[what] ?? `<${what}>`}`;
    const isPassword = what === 'password' || what === 'new password';
    return `${name}=${isPassword ? `[secret: ${login?.name}]` : `<${what}>`}`;
  }
  if (step.do === 'go' || step.do === 'get') return `${step.do}:${step.address}`;
  if (step.do === 'send') {
    return `send:${step.isOfPage ? 'the form of' : step.method} ${step.address}`;
  }
  if (step.do === 'key') return `key:${step.key}`;
  if (step.do === 'give') return `file:${step.name}=${step.file.name}`;
  return step.do === 'set' ? `${step.name}=${step.value}` : say(step);
}

/** Neither a tab nor an address is a mistake that is better heard before anything is opened. */
export function checkPlace(where: string): void {
  if (isTab(where) || parseAddress(where)?.host || /[.:/]/.test(where)) return;
  throw new MatchaError('BAD_INPUT', `${where} is not a tab or an address.`, { next: 'status' });
}

export class Stuck extends Error {
  readonly next: string | undefined;

  constructor(problem: string, next?: string) {
    super(problem);
    this.next = next;
  }
}

/** It may have been done, and nobody can tell. */
export class Unsure extends Stuck {}

const TOO_MANY = 429;

/** Does it say something about the whole site, or about what may be done there? Then the next one ends like it. */
export const isForAll = (error: Error): boolean =>
  error instanceof Unsure ||
  error.message === BOT_CHECK ||
  (error instanceof MatchaError &&
    (['LOGIN_EXPIRED', 'NOT_ALLOWED', 'LOCKED'].includes(error.code) || error.cause === TOO_MANY));

/** Says why something was not found, in a way that helps to say it better. */
function notFound(name: string, use: Use, found: Exclude<Target, { ref: string }>): Stuck {
  const { others = [], ...rest } = found;
  if (others.length > 0) {
    const sites = others.join(' and ');
    const { message } = notFound(name, use, rest as typeof found);
    return new Stuck(
      `${message} There is a page of ${sites} inside this one, and this is not for that site. Is it meant to be? Then name it at the top too.`,
    );
  }
  if ('off' in found) {
    return new Stuck(
      `"${name}" is there, but it can't be used right now. Maybe something else has to be filled in first.`,
    );
  }
  if ('many' in found) {
    return new Stuck(
      `${found.many.length} things here are called "${name}". Say which one: ${listed(found.many)}.`,
    );
  }
  if (found.elsewhere) {
    return new Stuck(
      `Nothing called "${name}" is here. There is only ${inQuotes(found.elsewhere)}, and that is another one.`,
    );
  }
  if (found.words) {
    return new Stuck(
      `"${name}" is only words here, not a button. If it can be pressed anyway, call it ${found.words}.`,
    );
  }
  if (found.choices) {
    return new Stuck(
      `"${name}" is a group, and that is not one of its choices. It has: ${listed(found.choices)}.`,
    );
  }
  const what = use === 'set' ? 'No field here is' : 'Nothing to press here is';
  const why = SELECTOR.test(name) ? ` ${NO_SELECTOR}` : '';
  return new Stuck(`${what} called "${name}".${why}${insteadOf(found)}`);
}

/** The way to write CSS in a "get", like "(#status)" or "(input[name=q])". */
const SELECTOR = /^\([a-z]*[#.[]/i;
/** It could try out what is hidden, like a key in a field. To read, that is taken out first. */
const NO_SELECTOR = 'It is the name that the page shows, and CSS is only to read, with get.';

const listed = (all: string[]) =>
  all
    .slice(0, MOST_CHOICES)
    .map((one) => inQuotes(one))
    .join(', ') + (all.length > MOST_CHOICES ? ', and more' : '');

/** What someone could have meant. */
function insteadOf({ close, buttons, fields }: Extract<Target, { close: string[] }>): string {
  if (close.length > 0) return ` These come close: ${listed(close)}.`;
  if (buttons) return ` To press there is ${listed(buttons)}, and that may open one.`;
  if (!fields) return '';
  return fields.length > 0 ? ` The fields here: ${listed(fields)}.` : ' There is no field here.';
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
  picked?: string[];
  isEmpty?: boolean;
}

/**
 * Is it not as it was filled in any more? For words that is only sure when they are gone: many sites write them
 * in their own way, like "5,000" for "5000". And some lists that a site made itself don't say what is picked.
 */
function isLost({ is, isPick, picked, isEmpty }: Holder, value: string): boolean {
  if (isPick) return is === 'off';
  if (is === 'on' || is === 'off') return is !== value;
  if (picked) return pickFrom(picked, value) === undefined;
  return isEmpty === true && value !== '';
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
    // One of a list where several can be picked: "Norway=on".
    if ('ref' in opens && ['on', 'off'].includes(opens.is)) return { ...opens, isPick: false };
    if (!isLast && !('many' in found)) continue;
    if (!('ref' in opens)) throw notFound(name, 'set', found);
    const close = 'close' in found && found.close.length > 0;
    throw new Stuck(
      `"${name}" is something to press, not a field. ${close ? `These fields come close: ${listed(found.close)}. ` : ''}If it opens a list, take two steps: ${inQuotes(name)} ${inQuotes(value)}.`,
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
    const message = error.message.replaceAll(new RegExp(`\\b${ref}\\b`, 'g'), () => inQuotes(name));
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
  if (action.do !== 'drag' && (!('ref' in action) || isRef(action.ref))) {
    return runner.act(tab, action, more);
  }
  try {
    if (action.do === 'drag') {
      return await runner.act(
        tab,
        { ...action, along: await placesFrom(runner, tab, action.along) },
        more,
      );
    }
    const { ref: name } = action;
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

/** What to drag, and where to. A place to put something is often no more than words, like the name of a list. */
async function placesFrom(
  runner: Runner,
  tab: string,
  along: (string | Point)[],
  ms = 0,
): Promise<(string | Point)[]> {
  const places: (string | Point)[] = [];
  for (const one of along) {
    const place = typeof one === 'string' ? (pointIn(one) ?? one) : one;
    if (typeof place !== 'string' || isRef(place)) {
      places.push(place);
      continue;
    }
    const now = await runner.find(tab, place, 'click', 0);
    const found = refOf(now) || ms === 0 ? now : await runner.find(tab, place, 'click', ms);
    const ref = refOf(found);
    if (!ref) throw notFound(place, 'click', found as Exclude<Target, { ref: string }>);
    places.push(ref);
  }
  return places;
}
const refOf = (found: Target) =>
  'ref' in found ? found.ref : 'words' in found ? found.words : undefined;

/** Something to look at, which does not have to be something to press. */
export async function seenAs(runner: Runner, tab: string, name: string): Promise<string> {
  const found = await runner.find(tab, name, 'click', 0);
  const ref = refOf(found);
  if (ref) return ref;
  const { message } = notFound(name, 'click', found as Exclude<Target, { ref: string }>);
  throw new MatchaError('NOT_FOUND', message, { next: `look ${tab}` });
}

export interface Way {
  /** A tab, or an address to open. */
  where: string;
  ms: number;
  /** Waits less than that when what it waits for can't come any more. */
  givesUp?: boolean;
  max?: number | undefined;
  /** One of many rows. Then the words that it had to see are enough, and not the page around them. */
  isRow?: boolean | undefined;
  /** It goes no further once it is somewhere else. */
  site?: string | undefined;
  only?: Only | undefined;
  login?: Login | undefined;
  trail?: Trail | undefined;
  lands?: Landing | undefined;
  known?: Known | undefined;
}

/** What was asked already, for whoever does the same for many. What is there for all of them is asked once. */
export type Known = Map<string, Promise<DataAnswer>>;

/** Nothing was sent, because there is something in the form of that page that is not like in the ones before. */
export class OtherForm extends MatchaError {
  constructor() {
    super('SITE_CHANGED', 'The form of that page has something else in it, so nothing was sent.');
  }
}

/** For whoever knows what it looks like when a form was taken. */
export interface Landing {
  /** What the page that it leads to has to say then. */
  words: string[];
  /** What is sent in there. The page can show that, too. */
  sent: string[];
  /** What has to be in the form of its page. If not, nothing is sent, and the steps end with `OtherForm`. */
  same?: Record<string, string> | undefined;
  /** What there is to say about it. Undefined when nobody can tell if it worked. */
  saysOf: (landed: Landed) => Record<string, string> | undefined;
}

/** Where some steps were taken, for whoever wants to know. */
export interface Trail {
  /** Every tab that it was in. A click can open another one. */
  tabs: Set<string>;
  /** The page that it began on. */
  from: string;
}

/** Does steps one after the other, and stops at the first that does not work. */
export class Walk {
  readonly seen: string[] = [];
  readonly notices: string[] = [];
  /** Where it led after something was sent, without anything that shows that it was taken. */
  readonly led: Led[] = [];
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
  /** Something was sent, and what came back does not say if it worked. What is read after it can. */
  doubt: { name: string; problem: string } | undefined;
  /** Who answered last. */
  answered = '';
  /** Where it is. A click can open another tab, and then the next step is for that one. */
  tab = '';
  url = '';
  readonly #runner: Runner;
  readonly #way: Way;
  readonly #ms: number;
  readonly #patience: { givesUp: boolean };
  readonly #max: number;
  /** What was asked for already, in the order of the steps. */
  readonly #asked: Promise<DataAnswer>[] = [];
  /** The list that a name was read in, also when nothing is in it. */
  readonly #lists = new Map<string, DataAnswer>();
  /** The next step says what to wait for, so this one need not wait for the page to be quiet. */
  #isQuick = false;
  /** What was filled in since someone last looked if it is still so. */
  readonly #filled = new Map<string, string>();
  /** Some of that was picked, and nobody has seen yet what the page does with it. */
  #isOpen = false;
  /** Where the last press was, to come back to. */
  #from = { tab: '', url: '' };
  /** Lines that were there before the last press, and those that nobody saw before it. */
  readonly #old = new Set<string>();
  #new: string[] = [];

  constructor(runner: Runner, way: Way) {
    this.#runner = runner;
    this.#way = way;
    this.#ms = way.ms;
    this.#patience = { givesUp: way.givesUp ?? false };
    this.#max = way.max ?? START_OF_PAGE;
  }

  /** What was read on the way, by name. The last one counts. */
  get read(): Read {
    return Object.assign({}, ...this.data.map(({ values }) => values));
  }

  /** The list that some blank of this step is from. Then it is a question for each one in there. */
  listFor(step: Step): DataAnswer | undefined {
    if (step.do !== 'get') return undefined;
    const name = blanksIn(step).find((name) => this.#lists.has(name));
    return name === undefined ? undefined : this.#lists.get(name);
  }

  /** Asks for each one in a list, a few at a time, and puts what it reads beside it. */
  async each(
    list: DataAnswer,
    fields: Asking['fields'],
    questionFor: (row: Read) => Asking,
  ): Promise<string> {
    const { length } = list.rows;
    for (const name of Object.keys(fields)) this.#lists.set(name, list);
    if (length > MOST_EACH) {
      throw new Stuck(
        `There are ${length} in the list, and that would be ${length} questions. Take the first ones, like items[:10].name.`,
      );
    }
    const nothing = Object.fromEntries(Object.keys(fields).map((name) => [name, null]));
    const asked = new Map<string, Promise<DataAnswer>>();
    const problems: (Stuck | MatchaError)[] = [];
    const lacking: DataAnswer['missing'][] = [];
    let isOver = false;
    const ask = async (row: Read): Promise<Read> => {
      try {
        const { do: _, ...wanted } = questionFor(row);
        const key = JSON.stringify(wanted);
        const question = asked.get(key) ?? this.#runner.get(wanted);
        asked.set(key, question);
        const answer = await question;
        // One that is not there says nothing about the others. These do.
        isOver ||= answer.status === 401 || answer.status === 429;
        checkAnswer(answer, fields);
        lacking.push(answer.missing);
        return { ...row, ...nothing, ...inOne(answer) };
      } catch (error) {
        if (!(error instanceof Stuck || error instanceof MatchaError)) throw error;
        isOver ||= error instanceof MatchaError && error.code === 'NOT_ALLOWED';
        problems.push(error);
        return { ...row, ...nothing };
      }
    };
    const rows: Read[] = [];
    for (let at = 0; at < length && !isOver; at += AT_ONCE) {
      rows.push(...(await Promise.all(list.rows.slice(at, at + AT_ONCE).map(ask))));
    }
    const [problem] = problems;
    if (problem && (isOver || problems.length === length)) throw problem;
    list.rows = rows;
    if (problem) {
      this.notices.push(`${problems.length} of ${length} have nothing more: ${problem.message}`);
    }
    for (const name of Object.keys(fields)) {
      const why = lacking.map((one) => one[name]);
      if (why[0] && why.every(Boolean)) this.notices.push(why[0]);
    }
    this.doubt = undefined;
    return `for each of ${length}`;
  }

  async #start(address = this.#way.where): Promise<void> {
    const only = this.#way.only ? [this.#way.only] : [];
    const look = isTab(address)
      ? await this.#runner.look(address, ...only)
      : await this.#runner.open(address, ...only);
    this.before = look;
    this.#isIn(look.tab);
    if (!isTab(address)) this.own.add(look.tab);
    this.url = look.url;
    if (this.#way.trail) this.#way.trail.from ||= look.url;
    this.#new = look.lines;
    this.#hear(look.notices);
  }

  #isIn(tab: string): void {
    this.tab = tab;
    this.#way.trail?.tabs.add(tab);
  }

  #hear(notices: string[]): void {
    this.notices.push(...notices);
    if (saysBotCheck(notices)) {
      throw new Stuck(BOT_CHECK, askAtCheck(this.url, this.tab));
    }
  }

  /** Asks for data that a later step wants. It changes nothing, so it need not wait for its turn. */
  ask(step: Asking): void {
    const { do: _, ...wanted } = step;
    const { known, only } = this.#way;
    const code = JSON.stringify(wanted);
    const answer = known?.get(code) ?? this.#runner.get(wanted, only);
    known?.set(code, answer);
    // A problem with it counts when its turn comes. The next one may ask again.
    answer.catch(() => known?.delete(code));
    this.#asked.push(answer);
  }

  /** Says what is good to know: another name that the page has for it, or that nothing happened. */
  async take(step: Step, next?: Step): Promise<string | undefined> {
    if (!isField(step)) await this.settle();
    if (step.do === 'get') return this.#get(step);
    if (step.do === 'send') return this.#send(step);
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
    if (step.do === 'via') return this.#via(step.site);
    if (step.do !== 'go') this.mustBeHere();
    // The next step waits for its own thing. But what is read next could still be the old answer.
    this.#isQuick = next !== undefined && next.do !== 'see' && !isAsking(next);
    if (step.do === 'maybe') return this.#maybe(step.steps, next);
    if (step.do === 'click') return this.#click(step.name, step.passkey);
    if (step.do === 'go') return this.#go(step.address);
    if (step.do === 'own') return this.#own(step);
    if (step.do === 'set') {
      const secret = secretIn(step.value);
      return secret ? this.#secret(step.name, secret) : this.#set(step.name, step.value);
    }
    if (step.do === 'give') await this.#give(step.name, step.file);
    else if (step.do === 'key') await this.#act(step.key, { do: 'press', key: step.key });
    else if (step.do === 'drag') return this.#drag(step.along);
    else return this.#see(step.text);
    return undefined;
  }

  /** What is for one site is not for another one that a page led to. */
  mustBeHere(): void {
    const { site } = this.#way;
    if (!site || isItsOwn(site, this.url)) return;
    const { host } = new URL(this.url);
    throw new Stuck(`This is ${host || 'an empty page'} now, and this is only for ${site}.`);
  }

  /**
   * To pick something can change other fields: with another country, the list of states is another one. So all
   * fields are filled in first. Then this waits once, looks, and puts right what the page has changed.
   */
  async settle(): Promise<void> {
    const filled = [...this.#filled];
    this.#filled.clear();
    if (!this.#isOpen) return;
    this.#isOpen = false;
    let lost: [string, string][] = [];
    for (let tries = 0; tries <= TRIES; tries++) {
      await this.#runner.settle(this.tab);
      lost = await this.#lostOf(filled);
      if (lost.length === 0) return;
      if (tries === TRIES) break;
      // This page does change other fields, so from here on it gets its time after each one.
      this.#isQuick = false;
      for (const [name, value] of lost) await this.#set(name, value, true);
      this.#filled.clear();
    }
    const names = lost.map(([name]) => JSON.stringify(name)).join(' and ');
    throw new Stuck(
      `${names} ${lost.length > 1 ? 'do' : 'does'} not stay as filled in. The page changes that back.`,
    );
  }

  /** One that is not there any more is not lost: with another choice, a form can have other fields. */
  async #lostOf(filled: [name: string, value: string][]): Promise<[string, string][]> {
    const lost: [string, string][] = [];
    for (const [name, value] of filled) {
      const holder = await holderOf(this.#runner, this.tab, [name, value]).catch(
        (error: unknown) => {
          if (error instanceof Stuck || error instanceof MatchaError) return undefined;
          throw error;
        },
      );
      if (holder && isLost(holder, value)) lost.push([name, value]);
    }
    return lost;
  }

  /** Fills in or picks, which is not the same as to press something: see `isField`. */
  async #put(name: string, action: Action): Promise<void> {
    const quick = this.#isQuick;
    await this.#act(name, action, { quick, again: true });
    if (quick && action.do !== 'type') this.#isOpen = true;
  }

  async #act(
    name: string,
    action: Action,
    how: { quick?: boolean; again?: boolean } = {},
  ): Promise<boolean> {
    const more = { ...how, ms: this.#ms };
    const act = () => this.#runner.act(this.tab, action, more);
    const change = 'ref' in action ? await sayingName(name, action.ref, act) : await act();
    const isChanged = this.#follow(change);
    if (change.refused) throw new Stuck(change.refused);
    return isChanged;
  }

  async #go(address: string): Promise<undefined> {
    const { url, notices, lines } = await this.#runner.go(this.tab, address);
    this.isElsewhere = true;
    // Another page is not proof of anything. It only shows how things are.
    this.#old.clear();
    this.#new = lines;
    this.url = url;
    this.#hear(notices);
  }

  async #get(step: Asking): Promise<undefined> {
    if (this.#asked.length === 0) this.ask(step);
    const answer = (await this.#asked.shift()) as DataAnswer;
    checkAnswer(answer, step.fields);
    this.#keep(answer, step.fields);
    this.doubt = undefined;
  }

  #keep(answer: DataAnswer, fields: Asking['fields']): void {
    this.answered = answer.url;
    const inRows = listsIn(fields);
    for (const name of Object.keys(fields)) {
      if (inRows.has(name)) this.#lists.set(name, answer);
      else this.#lists.delete(name);
    }
    const { values, rows, lists } = answer;
    const isSome = Object.keys(values).length + rows.length > 0 || lists || 'whole' in answer;
    if (isSome) this.data.push(answer);
    this.notices.push(...Object.values(answer.missing));
  }

  /** Only when its turn comes, so when all before it has worked. And never a second time. */
  async #send(step: Sending): Promise<string> {
    if (this.doubt) {
      throw new Stuck(
        'Nobody can tell yet if what was sent before this worked. Put a get(…) or a see(…) between them.',
      );
    }
    const { do: _, ...wanted } = step;
    // What the page shows was there before.
    this.#outdate();
    const { lands, only } = this.#way;
    const answer = await this.#runner.send(wanted, lands, only);
    if (answer.isOther) throw new OtherForm();
    checkSent(answer, step);
    this.#keep(answer, step.fields);
    const { host } = new URL(answer.url);
    const { says, landed } = answer;
    const wants = Object.keys(step.fields).length > 0;
    const said = landed && !wants ? lands?.saysOf(landed) : undefined;
    if (says && !said) this.notices.push(`${host} says: ${says}`);
    if (answer.status === NOT_CHANGED) {
      this.notices.push(`${host} says that nothing changed. It was like that already.`);
    }
    if (answer.made) this.data.push({ ...answer, values: answer.made });
    const instead = answer.instead ?? (lands && landed ? (says ?? '') : undefined);
    if (said) this.data.push({ ...answer, values: said });
    else if (answer.leadsOn || (answer.isTaken && answer.remarks?.length)) {
      this.led.push(ledTo(answer, textsAlong(wanted)));
    } else if (instead !== undefined && !wants && !answer.isTaken) {
      const page = instead ? `a page, ${JSON.stringify(instead)}` : 'an empty page';
      const says = answer.remarks?.map((one) => JSON.stringify(one)).join(', ');
      const why = `${host} answered with ${page}, and that does not say if it worked.${says ? ` It says: ${says}.` : ''}`;
      this.doubt = { name: say(step), problem: `${why} ${LOOK_FIRST}` };
    }
    return String(answer.status);
  }

  #outdate(): void {
    for (const line of this.#new) this.#old.add(plain(line));
    this.#new = [];
  }

  /** Says if anything on the page is different now. */
  #follow(change: Change): boolean {
    const from = this.url;
    this.#outdate();
    this.#new = change.lines ?? change.now;
    this.url = change.url;
    this.isElsewhere ||= change.lines !== undefined;
    if (change.lines) this.#isIn(change.tab);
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
      await this.#runner.wait(this.tab, name, this.#ms, this.#patience);
      await give();
    }
  }

  async #see(text: string): Promise<string | undefined> {
    const { found, isStill } = await this.#runner.wait(this.tab, text, this.#ms, this.#patience);
    if (!found) {
      const why = isStill ? ', and nothing moves on this page any more' : '';
      throw new Stuck(`"${text}" did not show up${why}.`);
    }
    const { lines } = await this.#runner.look(this.tab);
    const has = (line: string) => line.toLowerCase().includes(text.toLowerCase());
    const shown = lines.map(plain).filter(has);
    this.isOld = shown.length > 0 && shown.every((line) => this.#old.has(line));
    if (!this.isOld) this.doubt = undefined;
    this.#new.push(...lines);
    if (this.#way.isRow) {
      this.seen.push(around(shown[0] ?? text, text));
      return this.isOld ? OLD_NEWS : undefined;
    }
    const part = fitting(narrow(lines, { find: text }), this.#max);
    this.seen.push(part.text);
    if (part.left_out > 0) {
      this.isCut = true;
      this.notices.push(
        `There is more with "${text}" than fits here: ${part.left_out} letters are left out. "look" with --find shows them, and --max shows more next time.`,
      );
    }
    return this.isOld ? OLD_NEWS : undefined;
  }

  /** What the login has. The secret ones go straight from the vault into the page. */
  async #own({ name, what }: Doing & { do: 'own' }): Promise<string | undefined> {
    const { login } = this.#way;
    if (!login) throw new Stuck(`Nobody said which login ${name} is for.`);
    if (what === 'email' || what === 'username') {
      const value = login[what];
      if (value) return this.#set(name, value);
      throw new Stuck(
        `${login.name} has no ${what === 'email' ? 'email address' : 'user name'}, and ${JSON.stringify(name)} wants one.`,
      );
    }
    if (what !== 'code from email') return this.#secret(name, login.name, what === 'code');
    if (login.sent) return this.#set(name, login.sent);
    // First see if the site asks for it at all. It could have said no to what came before.
    await findIt(this.#runner, this.tab, name, 'set', this.#ms);
    throw new Stuck(
      `The site wants the code that it sent in an email${login.email ? ` to ${login.email}` : ''}. Look it up, or ask the person for it, and then go on. Do not let the site send another one meanwhile: then this one stops working.`,
      login.next(this.tab),
    );
  }

  /** Nobody looks later if a secret is still there, so what may change it goes first. */
  async #secret(name: string, secret: string, code = false): Promise<string | undefined> {
    const quick = this.#isQuick;
    await this.settle();
    return this.#fresh(async () => {
      const { ref, as } = await findIt(this.#runner, this.tab, name, 'set', this.#ms);
      const put = () => this.#runner.fill(this.tab, ref, secret, { code, quick });
      this.#follow(await sayingName(name, ref, put));
      return as && `${JSON.stringify(as)} here`;
    });
  }

  /** Waits for the first of them, or for what comes after all of them. */
  async #maybe(steps: Doing[], next?: Step): Promise<string | undefined> {
    const [first] = steps;
    for (const end = Date.now() + this.#ms; first; ) {
      if (await this.#isThere(first)) {
        for (const [at, step] of steps.entries()) await this.take(step, steps[at + 1] ?? next);
        return undefined;
      }
      if (next && (await this.#isThere(next))) return 'not needed';
      if (Date.now() >= end) {
        const other = next ? `, and nor did ${JSON.stringify(say(next))}` : '';
        throw new Stuck(`${JSON.stringify(say(first))} did not show up${other}.`);
      }
      await pause(LOOK_AGAIN_MS);
    }
    return undefined;
  }

  async #isThere(step: Step): Promise<boolean> {
    if (step.do === 'see') return (await this.#runner.wait(this.tab, step.text, 0)).found;
    if (!('name' in step)) return false;
    const use = step.do === 'click' ? 'click' : 'set';
    return 'ref' in (await this.#runner.find(this.tab, step.name, use, 0));
  }

  /** Another site has its turn, here or in a tab of its own. What it asks there is for the agent. */
  async #via(other: string): Promise<undefined> {
    const { site } = this.#way;
    let wasThere = false;
    let backSince: number | undefined;
    for (const end = Date.now() + this.#ms; ; await pause(LOOK_AGAIN_MS)) {
      const tabs = await this.#runner.tabs();
      const of = (id: string) => tabs.find(({ tab }) => tab === id);
      // One that was opened for this closes itself when it is done.
      const here = of(this.tab) ?? of(this.#from.tab);
      if (!here) throw new Stuck(`The page closed its tab on the way to ${other}.`);
      wasThere ||= isItsOwn(other, here.url);
      const isBack = !site || isItsOwn(site, here.url);
      if (isBack && (wasThere || here.tab !== this.tab || here.url !== this.#from.url)) {
        backSince ??= Date.now();
        // It says what it knows to the page that opened it, and then it closes.
        if (here.tab !== this.#from.tab && Date.now() - backSince < CLOSING_MS) continue;
        const { lines, url, notices } = await this.#runner.look(here.tab);
        this.#isIn(here.tab);
        this.url = url;
        this.isElsewhere = true;
        this.#new = lines;
        this.notices.push(...notices);
        return undefined;
      }
      if (Date.now() < end) continue;
      this.url = here.url;
      const { host } = new URL(here.url);
      if (isBack) throw new Stuck(`Pressing that did not lead to ${other}.`);
      if (!isItsOwn(other, here.url)) {
        throw new Stuck(`This is ${host} now, and the manifest only says ${other}.`);
      }
      throw new Stuck(
        `${host} wants something first. Look at it. What it may share about someone, and which account to use, is for that person to say.`,
        `ask help "Go on at ${sayable(here.url)}" --tab ${here.tab} --live`,
      );
    }
  }

  async #drag(names: string[]): Promise<string | undefined> {
    return this.#fresh(async () => {
      const along = await placesFrom(this.#runner, this.tab, names, this.#ms);
      const isChanged = await this.#act(names.join('='), { do: 'drag', along });
      return isChanged ? undefined : 'nothing changed';
    });
  }

  #click(name: string, passkey?: 'mine' | 'new'): Promise<string | undefined> {
    return this.#fresh(async () => {
      const at = pointIn(name);
      if (at) return (await this.#act(name, { do: 'point', at })) ? undefined : 'nothing changed';
      const { ref, as } = await findIt(this.#runner, this.tab, name, 'click', this.#ms);
      this.#from = { tab: this.tab, url: this.url };
      if (passkey) return this.#withPasskey(name, ref);
      const isChanged = await this.#act(name, { do: 'click', ref });
      const notes = [as && `${JSON.stringify(as)} here`, !isChanged && 'nothing changed'];
      return notes.filter(Boolean).join(', ');
    });
  }

  async #withPasskey(name: string, ref: string): Promise<string | undefined> {
    const { login } = this.#way;
    if (!login) throw new Stuck(`Nobody said which login ${name} is for.`);
    const press = () => this.#runner.act(this.tab, { do: 'click', ref }, { passkey: login.name });
    const change = await sayingName(name, ref, press);
    this.#follow(change);
    if (change.notices.includes(NO_PASSKEY)) throw new Stuck(NO_PASSKEY);
    return undefined;
  }

  /**
   * "x ==38" is 38 where the page says "x =" before the field, and "=38" where it only says "x". Someone who
   * copies the whole name should not have to know that a step has a "=" of its own.
   */
  async #valueFor(name: string, given: string, ref: string): Promise<string> {
    const [, value] = /^\s*=(.*)$/s.exec(given) ?? [];
    if (value === undefined || isRef(name)) return given;
    const found = await this.#runner.find(this.tab, `${name.trim()} =`, 'set', 0);
    return 'ref' in found && found.ref === ref ? value : given;
  }

  #set(name: string, given: string, isExact = false): Promise<string | undefined> {
    return this.#fresh(async () => {
      const ms = this.#ms;
      const { ref, is, isPick, as } = await holderOf(this.#runner, this.tab, [name, given], { ms });
      const value = isExact ? given : await this.#valueFor(name, given, ref);
      if (isPick) {
        if (is === 'off') await this.#put(name, { do: 'click', ref });
      } else if (is === 'on' || is === 'off') {
        if (value !== 'on' && value !== 'off') throw new Stuck(`"${name}" can only be on or off.`);
        if (value !== is) await this.#put(name, { do: 'click', ref });
      } else if (is === 'field') {
        await this.#put(name, { do: 'type', ref, text: value, enter: false });
      } else await this.#put(name, { do: 'choose', ref, option: value });
      // Also when it was so already.
      this.#filled.set(name, value);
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

const OLD_NEWS = 'it was there before the last press too';
/** Letters. So much on each side of some words shows what they are about. */
const BESIDE = 40;
/** The words, and a little of what the page says before and after them. */
function around(line: string, words: string): string {
  const at = Math.max(0, line.toLowerCase().indexOf(words.toLowerCase()));
  const [start, end] = [Math.max(0, at - BESIDE), at + words.length + BESIDE];
  return `${start > 0 ? '…' : ''}${line.slice(start, end)}${end < line.length ? '…' : ''}`;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const plain = (line: string) => withoutRefs(line).replace(/^\s*\+?\s*/, '');

/** Whoever says what they want to see gets that, and needs little of the rest. */
const REST_OF_PAGE = 1000;
/** Short lines are what others belong to, like "table". Those stay. */
const isLong = (line: string) => line.trim().length > 40;

/** Why nothing was found. Many fields can have the same reason. */
const whyNothing = (missing: DataAnswer['missing']) =>
  [...new Set(Object.values(missing))].join(' ');

/** There is no tab yet that a person could do it in. */
const atCheck = (url: string) =>
  new MatchaError('NOT_ALLOWED', `${BOT_CHECK} Open it, and a person can.`, {
    next: `open ${url}`,
  });

/** Why this is not what was asked for. */
function checkAnswer(
  { url, status, instead, missing, whole, there = [] }: DataAnswer,
  fields: Asking['fields'],
  isSent = false,
): void {
  const { host } = new URL(url);
  const has = there.length > 0 ? `\nWhat the page has:\n${there.join('\n')}` : '';
  const said = instead ? ` It says: ${instead}` : '';
  if (isBotCheck(instead ?? '', url)) throw atCheck(url);
  if (status === 401) {
    const problem = `${host} wants a login for this.${said}${isSent ? OF_A_FORM : ''}`;
    throw new MatchaError('LOGIN_EXPIRED', problem, { next: 'secrets' });
  }
  const problem =
    status === TOO_MANY
      ? `${host} had too many questions. Wait a while.${said}`
      : status >= 400
        ? `${host} answered ${status}.${said}`
        : instead !== undefined
          ? `${host} did not answer with data.${said}${Object.keys(fields).length > 0 ? '' : OF_A_PAGE}${has}`
          : undefined;
  if (problem) throw new MatchaError('SITE_CHANGED', problem, { cause: status });
  if (whole !== undefined || Object.keys(missing).length < Object.keys(fields).length) return;
  // One of a list that is not in there. The site is as it should be.
  if (wantedIn(fields).length > 0) throw new MatchaError('NOT_FOUND', whyNothing(missing));
  const isList = there.length > 0 && listsIn(fields).size > 0;
  const why = `Nothing was where it should be. ${whyNothing(missing)}${isList ? CAN_BE_EMPTY : ''}${has}`;
  throw new MatchaError('SITE_CHANGED', why);
}

const OF_A_PAGE = `\nFrom a page, say what to read: get('/tea/1', { title: '(h1)' })`;
const CAN_BE_EMPTY = ` Can that list be empty? Then read something else of the page too, like { title: '(h1)' }.`;
const OF_A_FORM = ` A form of its pages can work all the same: send('/orders/7/edit', { Status: 'Late' }).`;
const LOOK_FIRST = 'Look before you send it again.';
const LOOK_NOW = 'The steps after it read what is there now. Check that before you send it again.';

/** The same for what was sent. Only what is sure not to be done is a plain problem. */
function checkSent(answer: SendAnswer, { fields, isOfPage: isForm }: Sending): void {
  const { url, status, instead, missing, unsure, refused } = answer;
  const { host } = new URL(url);
  const said = instead ? ` It says: ${instead}` : '';
  // More comes after it.
  const before = said && /\w$/.test(said) ? `${said}.` : said;
  if (isBotCheck(instead ?? '', url)) throw atCheck(new URL(url).origin);
  if (unsure) throw new Unsure(`${unsure} It may have worked.`);
  if (status >= 500) {
    const problem = `${host} answered ${status}, so something went wrong there.${before}`;
    throw new Unsure(`${problem} It may have worked all the same.`);
  }
  if (status === 401 || status === TOO_MANY) checkAnswer(answer, fields, !isForm);
  if (status >= 400) throw new MatchaError('NOT_DONE', `${host} said no (${status}).${said}`);
  if (refused) {
    throw new MatchaError('NOT_DONE', `${host} says that it did not work: ${refused}`);
  }
  const { length } = Object.keys(fields);
  if (length > 0 && (instead !== undefined || Object.keys(missing).length === length)) {
    const why = whyNothing(missing) || `It is no data.${before}`;
    throw new Unsure(
      `${host} answered ${status}, but nothing was where it should be. ${why} It may have worked.`,
    );
  }
}

export type Read = Record<string, string | null>;
export interface Taking<S extends Step> extends Omit<Way, 'where' | 'ms'> {
  tab: string;
  steps: S[];
  /** Whoever says how long knows why, so then it waits that long. */
  seconds?: number | undefined;
  /** Puts in what is known by now, also from what a step before it read. */
  fill?: (step: S, read: Read) => S;
  /** The same for a step that is next. Throws when something is not known. */
  ready?: (step: S, read: Read) => S;
  /** With the answer in hand, nobody needs the tab that was opened for it. */
  isTidy?: boolean;
  /** Gets what went wrong, and not only the words for it. */
  hears?: (error: Error) => void;
  /** Gets all that was read, whole and with what it is. */
  gives?: (data: DataAnswer[]) => void;
  /** Gets where it led, for whoever says that for many together. Without this, it stands in the notices. */
  leads?: Leads | undefined;
}

export async function take<S extends Step>(
  runner: Runner,
  {
    tab: where,
    steps,
    seconds,
    max,
    site,
    only: given,
    login,
    hears,
    isRow,
    trail,
    lands,
    known,
    ...how
  }: Taking<S>,
): Promise<OutputOf<'run'>> {
  const { fill = same, ready = same, isTidy, gives, leads } = how;
  // Some go by way of another site to sign in, and say so.
  const others = steps.flatMap((step) => (step.do === 'via' ? [step.site] : []));
  const own: Only | undefined = given || !site ? undefined : { sites: [site, ...others] };
  const only = given ?? own;
  /** Whoever goes on from here can see all of it. */
  const free = () => {
    if (own) own.isOver = true;
  };
  const ms = (seconds ?? STEP_SECONDS) * 1000;
  const givesUp = seconds === undefined;
  const walk = new Walk(runner, {
    where,
    ms,
    givesUp,
    max,
    isRow,
    site,
    only,
    login,
    trail,
    lands,
    known,
  });
  const did: string[] = [];
  let problem: { problem: string; next?: string | undefined; isUnsure: boolean } | undefined;
  let asked = 0;
  for (const [at, one] of steps.entries()) {
    try {
      const isAsked = at < asked;
      if (!isAsked) {
        const group = togetherFrom(steps, at, (step) => walk.listFor(step) !== undefined);
        asked = at + group.length;
        // What they ask about can still be changing.
        if (group.length > 1) await walk.settle();
        for (const step of group.length > 1 ? group : [])
          walk.ask(ready(step, walk.read) as Asking);
      }
      const said = await stepOn(walk, one, { fill, ready, next: steps[at + 1] });
      if (at === steps.length - 1) await walk.settle();
      did.push(said);
    } catch (error) {
      const isKnown = error instanceof Stuck || error instanceof MatchaError;
      if (isKnown) hears?.(error);
      // Then there is nothing to show either.
      const isNothing = error instanceof MatchaError && !walk.before && did.length === 0;
      if (!isKnown || isNothing) {
        free();
        throw error;
      }
      const isUnsure = error instanceof Unsure;
      problem = { problem: error.message, next: error.next, isUnsure };
      break;
    }
  }
  const [failed, ...later] = steps.slice(did.length);
  const looked =
    failed && problem?.isUnsure ? await lookAfter(walk, [failed, ...later], { fill, ready }) : [];
  if (problem?.isUnsure) problem.problem += ` ${looked.length > 0 ? LOOK_NOW : LOOK_FIRST}`;
  // Nobody should do again what may be done.
  const left = problem?.isUnsure ? later.slice(looked.length) : steps.slice(did.length);

  const { before } = walk;
  gives?.(walk.data);
  if (leads) leads(walk.led);
  else walk.notices.push(...sayLed(walk.led));
  const data = dataOf(walk.data, max);
  const ended = {
    ...{ did: [...did, ...looked], ...(data.length > 0 && { data }) },
    problems: [
      ...(walk.doubt ? [walk.doubt] : []),
      ...(problem && failed
        ? [{ name: say(fill(failed, walk.read)), problem: problem.problem }]
        : []),
    ],
    not_done: left.flatMap((step) => wordsOf(fill(step, walk.read), login)),
    ...(problem?.next && { next: problem.next }),
  };
  free();
  const last = steps.at(-1)?.do;
  const isProven = last === 'see' && !walk.isCut && !walk.isOld;
  const isAnswered = ended.problems.length === 0 && (last === 'get' || last === 'send' || isProven);
  if (!before || (isTidy && isAnswered && walk.own.size > 0)) {
    // It ends with an answer. One that ends with a press leads somewhere, and that stays open.
    await Promise.all([...walk.own].map((tab) => runner.close(tab).catch(() => {})));
    const url = before ? walk.url : walk.answered;
    const nothing = { tab: '', url, title: '', hidden: [], ...NO_CHANGE, left_out: 0 };
    const seen = walk.seen.map(withoutRefs);
    return { ...nothing, seen, notices: [...new Set(walk.notices)], ...ended };
  }
  const after = await runner.look(walk.tab).catch(() => undefined);
  const { lines = [], ...info } = after ?? { ...before, lines: [], hidden: [], notices: [] };
  const [stuck] = ended.problems;
  // The site knows best why someone does not get in.
  if (login && stuck && !problem?.next)
    stuck.problem = withPage(stuck.problem, before, lines, steps);
  const change = compare(before.lines, lines);
  const isNew = !isTab(where) || walk.isElsewhere || problem !== undefined;
  const most = max ?? (walk.seen.length > 0 && !problem ? REST_OF_PAGE : START_OF_PAGE);
  const said = new Set(walk.seen.flatMap((part) => part.split('\n')).filter(isLong));
  const page = startOf(
    lines.flatMap((line, at) => {
      if (!said.has(line)) return [line];
      // Not twice. But nobody should think that nothing is there.
      return said.has(lines[at - 1] ?? '') ? [] : [line.replace(/\S.*/s, '(shown above)')];
    }),
    most,
  );
  const part = brief(change, most);
  const text = isNew ? page.text : part.now;
  const shown = new Set(text.split('\n').map((line) => line.replace(/^\+/, '').trim()));
  const isShown = (part: string) => part.split('\n').every((line) => shown.has(line.trim()));
  return {
    ...info,
    // Not twice.
    notices: [...new Set([...walk.notices, ...info.notices])].filter(
      (notice) => problem?.problem !== BOT_CHECK || !saysBotCheck([notice]),
    ),
    seen: walk.seen.filter((part) => !isShown(part)),
    ...(isNew ? { page: page.text, left_out: page.left_out, ...NO_CHANGE } : part),
    ...ended,
  };
}

/**
 * Reads what comes right after something that may have worked. That changes nothing, and it is what shows
 * if it did. Stops where that does not work either, or where it needs what nobody has seen.
 */
async function lookAfter<S extends Step>(
  walk: Walk,
  [failed, ...steps]: [S, ...S[]],
  how: Required<Pick<Taking<S>, 'fill' | 'ready'>>,
): Promise<string[]> {
  const looked: string[] = [];
  const unseen = new Set(isAsking(failed) ? Object.keys(failed.fields) : []);
  for (const one of steps) {
    if (one.do !== 'get' || blanksIn(one).some((name) => unseen.has(name))) break;
    try {
      looked.push(await stepOn(walk, one, how));
      for (const name of Object.keys(one.fields)) unseen.delete(name);
    } catch (error) {
      if (!(error instanceof Stuck || error instanceof MatchaError)) throw error;
      break;
    }
  }
  return looked;
}

/** Does what is next, and says what that was. */
async function stepOn<S extends Step>(
  walk: Walk,
  one: S,
  { fill, ready, next }: Required<Pick<Taking<S>, 'fill' | 'ready'>> & { next?: S | undefined },
): Promise<string> {
  const list = walk.listFor(one);
  const called = (step: S, note?: string) => (note ? `${say(step)} (${note})` : say(step));
  if (list && one.do === 'get') {
    const questionFor = (row: Read) => ready(one, { ...walk.read, ...row }) as Asking;
    return called(fill(one, walk.read), await walk.each(list, one.fields, questionFor));
  }
  const step = ready(one, walk.read);
  return called(step, await walk.take(step, next));
}

const same = <T>(one: T): T => one;

/** All that came back, as values. A few of something are one value then: "tea, milk". */
function inOne({ values, rows, lists = {} }: DataAnswer): Read {
  const together = (rows: Read[], list = '') =>
    Object.keys(rows[0] ?? {}).map((name) => {
      const texts = rows.flatMap((row) => row[name] ?? []);
      return [list + name, texts.length > 0 ? texts.join(', ') : null];
    });
  const inLists = Object.entries(lists).flatMap(([name, its]) => together(its, `${name}.`));
  return { ...values, ...Object.fromEntries([...together(rows), ...inLists]) };
}

const EMPTY_FIELD = /^\s*textbox ("(?:[^"\\]|\\.)+") \[\w+\](?! \[(?:disabled|readonly))[^:]*$/;
const ALERT = /^\s*alert(?: \[\w+\])?: (.+)$/;
const LONGEST_ALERT = 200;

/** Why a step for an account did not work, as far as the page shows it. */
function withPage(problem: string, before: Look, lines: string[], steps: Step[]): string {
  const old = new Set(before.lines.map(plain));
  const alert = lines.find((line) => ALERT.test(line) && !old.has(plain(line)));
  const says = ALERT.exec(alert ?? '')?.[1]?.slice(0, LONGEST_ALERT);
  if (says) {
    return `The page says: ${JSON.stringify(says)} (${problem}) Do not keep trying the same: sites lock accounts for that.`;
  }
  const strange = strangeTo(steps, lines);
  if (strange.length === 0) return problem;
  return `${problem} No step is about ${strange.join(' or ')}, and that is a field here. Is it needed? Then fill it in by hand, and put it in the manifest: matcha docs sign-in`;
}

const MOST_FIELDS = 4;
/** Empty fields on the page that none of the steps is about. They can also be for something else. */
function strangeTo(steps: Step[], lines: string[]): string[] {
  const all = steps.flatMap((step): Step[] => (step.do === 'maybe' ? step.steps : [step]));
  const known = new Set(all.flatMap((step) => ('name' in step ? step.name.toLowerCase() : [])));
  return lines
    .flatMap((line) => EMPTY_FIELD.exec(line)?.[1] ?? [])
    .filter((name) => !known.has(JSON.parse(name).toLowerCase()))
    .slice(0, MOST_FIELDS);
}

/** The questions from here on that need nothing from each other. All of them are asked at once. */
function togetherFrom<S extends Step>(
  steps: S[],
  from: number,
  isForEach: (step: S) => boolean,
): S[] {
  const read = new Set<string>();
  const group: S[] = [];
  for (const step of steps.slice(from)) {
    if (step.do !== 'get' || blanksIn(step).some((name) => read.has(name))) break;
    if (isForEach(step)) break;
    for (const name of Object.keys(step.fields)) read.add(name);
    group.push(step);
  }
  return group;
}

/** Whole rows, as many as fit. */
export function dataOf(
  all: Pick<DataAnswer, 'url' | 'values' | 'rows' | 'lists'>[],
  max = START_OF_PAGE,
): NonNullable<OutputOf<'run'>['data']> {
  let left = max;
  const size = (row: Read) => JSON.stringify(row).length;
  const cut = (rows: Read[]) => {
    const end = rows.findIndex((row) => {
      left -= size(row);
      return left < 0;
    });
    // One row always, or nobody could tell what is in there.
    const shown = end < 0 ? rows : rows.slice(0, Math.max(1, end));
    return { rows: shown, left_out: rows.length - shown.length };
  };
  return all.map(({ url, values, rows, lists }) => {
    left -= size(values);
    const own = cut(rows);
    const named = Object.entries(lists ?? {}).map(([name, its]) => [name, cut(its)]);
    return {
      ...{ url, values, ...(rows.length > 0 && { rows: own.rows }) },
      ...(lists && { lists: Object.fromEntries(named) }),
      left_out: own.left_out,
    };
  });
}
