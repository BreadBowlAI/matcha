import {
  type Action,
  type InputOf,
  key,
  MatchaError,
  type OutputOf,
  parseAddress,
} from '@matcha/protocol';
import { namesIn } from './hide.ts';
import { isRef, type Use } from './names.ts';
import { compare, cut, narrow } from './outline.ts';
import type { Look, Runner, Target } from './ports.ts';

/** One word after "do", and what it asks for. */
type Step =
  | { do: 'click'; name: string }
  | { do: 'set'; name: string; value: string }
  | { do: 'key'; key: string }
  | { do: 'see'; text: string };

const START_OF_PAGE = 4000;
const MOST_CHOICES = 8;
/** A page can draw a button again between finding it and pressing it. */
const TRIES = 3;
const LOOK_AGAIN_MS = 300;

/** `Login` presses, `Username=ada` fills in, `key:Enter` presses a key, and `see:Total` reads. */
export function readSteps(words: string[]): Step[] {
  return words.map((word): Step => {
    const [, kind, rest = ''] = /^(key|see):(.*)$/s.exec(word) ?? [];
    if (kind === 'see' && rest.trim()) return { do: 'see', text: rest.trim() };
    if (kind) {
      const parsed = key.safeParse(rest);
      if (parsed.success) return { do: 'key', key: parsed.data };
      throw new MatchaError('BAD_INPUT', `${word}: ${parsed.error.issues[0]?.message}`);
    }
    const at = word.indexOf('=');
    const name = (at < 0 ? word : word.slice(0, at)).trim();
    if (!name) throw new MatchaError('BAD_INPUT', `"${word}" does not say what to use.`);
    if (at < 0) return { do: 'click', name };
    const value = word.slice(at + 1);
    const [secret] = namesIn(value);
    if (secret) {
      throw new MatchaError('BAD_INPUT', '"do" does not put in secrets, but "sign-in" does.', {
        next: `sign-in ${secret}`,
      });
    }
    return { do: 'set', name, value };
  });
}

/** Never the value: it could be a password. */
const say = (step: Step) =>
  step.do === 'key' ? step.key : step.do === 'see' ? `see:${step.text}` : step.name;

const isTab = (text: string) => /^t\d+$/.test(text);

class Stuck extends Error {}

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
  const what = use === 'set' ? 'No field here is' : 'Nothing to press here is';
  const close = found.close.length > 0 ? ` These come close: ${listed(found.close)}.` : '';
  return new Stuck(`${what} called "${name}".${close}`);
}

async function refOf(runner: Runner, tab: string, name: string, use: Use, ms: number) {
  const found = await runner.find(tab, name, use, ms);
  if ('ref' in found) return found.ref;
  throw notFound(name, use, found);
}

/** The same, for one action. Refs stay as they are. */
export async function named(runner: Runner, tab: string, action: Action): Promise<Action> {
  if (!('ref' in action) || isRef(action.ref)) return action;
  try {
    const ref = await refOf(runner, tab, action.ref, action.do === 'click' ? 'click' : 'set', 0);
    return { ...action, ref };
  } catch (error) {
    if (error instanceof Stuck)
      throw new MatchaError('NOT_FOUND', error.message, { next: `look ${tab}` });
    throw error;
  }
}

/** Does steps one after the other, and stops at the first that does not work. */
class Walk {
  readonly seen: string[] = [];
  readonly notices: string[] = [];
  /** It went to another page on the way. */
  isElsewhere = false;
  readonly #runner: Runner;
  readonly #tab: string;
  readonly #ms: number;

  constructor(runner: Runner, tab: string, ms: number) {
    this.#runner = runner;
    this.#tab = tab;
    this.#ms = ms;
  }

  async take(step: Step): Promise<void> {
    if (step.do === 'key') return this.#act({ do: 'press', key: step.key });
    if (step.do === 'see') return this.#see(step.text);
    if (step.do === 'click') return this.#click(step.name);
    return this.#set(step.name, step.value);
  }

  async #act(action: Action): Promise<void> {
    // The next step waits for what it needs, so there is no need to wait after typing.
    const change = await this.#runner.act(this.#tab, action, { quick: action.do === 'type' });
    this.isElsewhere ||= change.lines !== undefined;
    this.notices.push(...change.notices);
  }

  async #see(text: string): Promise<void> {
    const { found } = await this.#runner.wait(this.#tab, text, this.#ms);
    if (!found) throw new Stuck(`"${text}" did not show up.`);
    const { lines } = await this.#runner.look(this.#tab);
    this.seen.push(cut(narrow(lines, { find: text }), START_OF_PAGE).text);
  }

  #click(name: string): Promise<void> {
    return this.#fresh(async () => {
      const ref = await refOf(this.#runner, this.#tab, name, 'click', this.#ms);
      await this.#act({ do: 'click', ref });
    });
  }

  async #set(name: string, value: string): Promise<void> {
    await this.#fresh(async () => {
      const { ref, is, isPick } = await this.#holder(name, value);
      if (isPick) {
        if (is === 'off') await this.#act({ do: 'click', ref });
      } else if (is === 'on' || is === 'off') {
        if (value !== 'on' && value !== 'off') throw new Stuck(`"${name}" can only be on or off.`);
        if (value !== is) await this.#act({ do: 'click', ref });
      } else if (is === 'list') await this.#act({ do: 'choose', ref, option: value });
      else if (is === 'field') await this.#act({ do: 'type', ref, text: value, enter: false });
      else {
        // A list that the site made itself opens when you press it.
        await this.#act({ do: 'click', ref });
        await this.#click(value);
      }
    });
  }

  /** What holds the value. "Size=Large" can also be a group called Size with a button for Large. */
  async #holder(name: string, value: string) {
    for (const end = Date.now() + this.#ms; ; ) {
      const pick = await this.#runner.find(this.#tab, `${name} > ${value}`, 'set', 0);
      if ('ref' in pick && ['on', 'off'].includes(pick.is)) return { ...pick, isPick: true };
      const left = end - Date.now();
      const found = await this.#runner.find(this.#tab, name, 'set', Math.min(LOOK_AGAIN_MS, left));
      if ('ref' in found) return { ...found, isPick: false };
      const isLast = left <= LOOK_AGAIN_MS || found.isStill;
      // Many sites make a drop-down out of a button. Pressing any other button would be a guess.
      const opens = await this.#runner.find(this.#tab, name, 'click', 0);
      if ('ref' in opens && opens.is === 'menu') return { ...opens, isPick: false };
      if (!isLast && !('many' in found)) continue;
      if (!('ref' in opens)) throw notFound(name, 'set', found);
      throw new Stuck(
        `"${name}" is something to press, not a field. If it opens a list, take two steps: ${JSON.stringify(name)} ${JSON.stringify(value)}.`,
      );
    }
  }

  async #fresh(work: () => Promise<void>): Promise<void> {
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

/** "matcha do": a whole form, or a whole order, in one command. */
export async function doSteps(
  runner: Runner,
  { tab: where, steps: words, seconds }: Pick<InputOf<'do'>, 'tab' | 'steps' | 'seconds'>,
): Promise<OutputOf<'do'> & { what: string }> {
  const steps = readSteps(words);
  if (!isTab(where) && !parseAddress(where)?.host && !/[.:/]/.test(where)) {
    throw new MatchaError('BAD_INPUT', `${where} is not a tab or an address.`, { next: 'status' });
  }
  const before: Look = isTab(where) ? await runner.look(where) : await runner.open(where);
  const { tab } = before;
  const walk = new Walk(runner, tab, seconds * 1000);
  const did: string[] = [];
  let problem: { problem: string; next?: string | undefined } | undefined;
  for (const step of steps) {
    try {
      await walk.take(step);
    } catch (error) {
      if (!(error instanceof Stuck || error instanceof MatchaError)) throw error;
      const next = error instanceof MatchaError ? error.next : undefined;
      problem = { problem: error.message, next };
      break;
    }
    did.push(say(step));
  }

  const after = await runner.look(tab).catch(() => undefined);
  const { lines = [], ...info } = after ?? { ...before, lines: [], hidden: [], notices: [] };
  const change = compare(before.lines, lines);
  const isNew = !isTab(where) || walk.isElsewhere || problem !== undefined;
  const page = cut(lines, START_OF_PAGE);
  const shown = new Set((isNew ? page.text.split('\n') : change.added).map((line) => line.trim()));
  const isShown = (part: string) => part.split('\n').every((line) => shown.has(line.trim()));
  const failed = steps[did.length];
  return {
    ...info,
    notices: [...new Set([...before.notices, ...walk.notices, ...info.notices])],
    did,
    // Not twice.
    seen: walk.seen.filter((part) => !isShown(part)),
    ...(isNew ? { page: page.text, added: [], gone: [] } : change),
    left_out: isNew ? page.left_out : 0,
    problems: problem && failed ? [{ name: say(failed), problem: problem.problem }] : [],
    not_done: words.slice(did.length),
    ...(problem?.next && { next: problem.next }),
    what: did.join(', '),
  };
}
