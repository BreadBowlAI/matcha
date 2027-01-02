import { setTimeout as sleep } from 'node:timers/promises';
import {
  type Change,
  compare,
  hide,
  type Look,
  lineOf,
  pickFrom,
  refsIn,
  type Scope,
  type Target,
} from '@matcha/core';
import {
  type Action,
  commandIn,
  inQuotes,
  MatchaError,
  type Point,
  type TabInfo,
} from '@matcha/protocol';
import type { Page } from 'playwright-core';
import { type Cover, coverOf, pressBeside, spotOn } from './cover.ts';
import { ACT_MS, click, hearKey, pickIn, press, pressEnter, wasGone } from './hands.ts';
import type { Learning } from './learning.ts';
import { FRAME_MS, framesOf, soon } from './loading.ts';
import { dragAlong, pressAt } from './pointing.ts';
import type { Secrets } from './secrets.ts';
import { firstLine, isStale, LOAD_MS, opens, placeOf, stale, type Tab, type Thing } from './tab.ts';

/** How long a page may take to show what it asked its site for. */
const LATE_MS = 2_500;
/** The same, when nothing changed at all. Most often nothing will. */
const LATE_SIGN_MS = 800;
/** How often to look if a thing is still there. */
const GONE_MS = 100;
/** Things. When more than this go away and nothing comes, the rest is still on its way. */
const MOST_GONE = 10;
const countOf = (lines: string[]) => lines.join(' | ').split(' | ').length;
/** Letters. More changes than this, at another address, is a new page. */
const MOST_CHANGED = 2_000;
/** Boxes take a moment to close. */
const CLOSING_MS = 400;
/** Letters. So much of what is in a list is named when the one that was asked for is not there. */
const MOST_LISTED = 500;
/** How much of something that is in the way is enough to know it by. */
const LONGEST = 60;
/** How long a page may take to notice the mouse. */
const WIGGLE_MS = 500;
/** A page can draw a list again between finding a choice in it and pressing it. */
const TRIES = 3;

interface Options {
  /** What the agent calls this environment. */
  name: string;
  secrets: Secrets;
  learning: Learning;
}

interface How {
  /** Does not wait for the page to finish: it has already, or the next step will. */
  isQuick?: boolean | undefined;
  /** Suggestions come a moment after the last letter. */
  isPatient?: boolean;
}

interface More {
  passkey?: string | undefined;
  quick?: boolean;
  again?: boolean;
  /** How long the choices in a list may take to show up. */
  ms?: number | undefined;
}

type Choosing = Action & { do: 'choose' };
/** How to open a list that a site made itself, if that is not open all the time. */
type Opens = 'open' | 'press' | 'type';

/** What is known about a change before anyone looks at the page again. */
type Done = Omit<Change, keyof TabInfo | 'notices'>;

/** Does things in a tab, and says what each one changed. */
export class Acting {
  readonly #options: Options;

  constructor(options: Options) {
    this.#options = options;
  }

  async act(tab: Tab, wanted: Action, more: More): Promise<Change> {
    await tab.ready();
    return this.#act(tab, wanted, more);
  }

  async #act(tab: Tab, wanted: Action, { passkey, quick, again, ms }: More = {}): Promise<Change> {
    const { learning, secrets, name } = this.#options;
    let action = wanted;
    if (wanted.do === 'choose') {
      const list = await tab.ask(wanted.ref, listAt);
      if (typeof list === 'string') return this.#pick(tab, wanted, list, ms);
      if (list) action = { ...wanted, option: await this.#optionIn(list, wanted.option) };
    }
    if (action.do !== 'scroll') {
      tab.trail.next();
      await learning.arrive(tab);
    }
    const isPrivate = passkey !== undefined;
    const step = isPrivate ? undefined : await learning.stepFor(tab, action);
    const ref = again && 'ref' in action ? action.ref : undefined;
    const work = () => (ref ? whileThere(tab, ref, this.#do(tab, action)) : this.#do(tab, action));
    const change = await this.#change(
      tab,
      'ref' in action ? action.ref : undefined,
      passkey ? () => secrets.withPasskey(tab, passkey, work) : work,
      { isQuick: quick, isPatient: action.do === 'type' && !action.enter },
    );
    if (sends(action) && !change.lines) change.refused = await this.#refusal(tab);
    // To pick something often changes other fields, and some of those ask the site first.
    if (quick && action.do !== 'type') tab.loading.owes = true;
    if (isPrivate || tab.loading.isAway) tab.trail.end();
    else if (action.do !== 'scroll') {
      tab.trail.add((await learning.isClear(tab, step)) ? step : undefined);
    }
    if (tab.wantsFile && 'ref' in action) {
      const command = commandIn(name, `upload ${tab.id} ${action.ref} <file>`);
      change.notices.push(`That asks for a file. To give one: matcha ${command}`);
    }
    if (tab.loading.isAway) return change;
    void learning.arrive(tab);
    if (action.do === 'click' && !change.lines) {
      const order = await orderOf(tab, action.ref);
      if (order) change.notices.push(`This column is sorted now: ${order}.`);
    }
    const isSame = !change.lines && change.now.length + change.gone.length === 0;
    if (action.do === 'click' && isSame && !tab.page.isClosed() && !(await hears(tab.page))) {
      const again = commandIn(name, `go ${tab.id} ${tab.quietAddress()}`);
      // Or it just went on to another page, and that is why it says nothing.
      if (tab.loading.movedOn) return this.#another(tab, change);
      change.notices.push(
        `Clicks do not reach this page any more: Chromium has a box of its own open, like for paying. Open the page again: matcha ${again}`,
      );
    }
    return change;
  }

  /** Why a form stayed where it is. */
  async #refusal(tab: Tab): Promise<string | undefined> {
    const says = tab.page.isClosed() ? undefined : await tab.loading.refusal();
    if (!says) return undefined;
    // The browser leads people to that field, so that is where one is now.
    const line = tab.seen?.lines.find((one) => one.includes(' [active]'));
    const [field = 'a field'] = line?.trim().split(' [') ?? [];
    const { why } = this.#options.secrets.quiet({
      why: [`The browser did not send this, because of the ${field}: ${says}`],
    });
    return why.join();
  }

  /** Puts a secret in a field. */
  async fill(
    tab: Tab,
    ref: string,
    name: string,
    {
      user,
      enter,
      code,
      quick,
    }: { user?: string | undefined; enter?: boolean; code?: boolean; quick?: boolean },
  ): Promise<Change> {
    const { page } = tab;
    await tab.ready();
    const secret = await this.#options.secrets.get(name);
    const field = await tab.thing(ref);
    const put = await this.#options.secrets.preparePut(
      page,
      field,
      secret,
      code ? 'code' : 'value',
    );
    tab.trail.end();
    const { username: text } = secret;
    if (user && !text) {
      throw new MatchaError('BAD_INPUT', `${name} has no user name saved. Type it yourself.`, {
        next: `type ${tab.id} ${user} <user name>`,
      });
    }
    const work = async () => {
      if (user && text) await this.#do(tab, { do: 'type', ref: user, text, enter: false });
      await put();
      if (enter) await pressEnter(page, field).catch(() => {});
      else await hearKey(page);
    };
    return this.#change(tab, ref, work, { isQuick: quick });
  }

  /** Presses something, like `act` does. For who does not want to hear what that changed. */
  async press(tab: Tab, ref: string): Promise<void> {
    await this.#do(tab, { do: 'click', ref });
  }

  /** Does something, and says what it changed. */
  async #change(
    tab: Tab,
    ref: string | undefined,
    work: () => Promise<void>,
    how: How = {},
  ): Promise<Change> {
    const changed = await this.watch(tab, ref);
    await work();
    return changed(how);
  }

  /** Call this before anything happens in a tab. What it gives back says what changed since. */
  async watch(tab: Tab, ref: string | undefined): Promise<(how: How) => Promise<Change>> {
    const { loading, seen } = tab;
    const what = ref && seen && lineOf(seen.lines, ref);
    const done = {
      what: what ? what.split(' [')[0] : undefined,
      ...{ added: [], gone: [], now: [], hidden: [] },
    };
    tab.opened = undefined;
    tab.wantsFile = false;
    tab.stir();
    tab.keepFresh();
    await loading.watch(await tab.frameOf(ref));
    return (how) => this.#changed(tab, seen, done, how);
  }

  /** A whole new page is shown as it is. */
  async #changed(
    tab: Tab,
    seen: Tab['seen'],
    done: Done,
    { isQuick = false, isPatient = false }: How,
  ): Promise<Change> {
    const { page, loading } = tab;
    tab.stir();
    await (isQuick ? loading.wake() : tab.settle(isPatient));
    if (page.isClosed() || loading.isAway || !seen || !(await tab.isSame())) {
      return this.#another(tab, done);
    }
    let { added, gone, now } = compare(seen.lines, await tab.remember());
    // Nothing new here, but a new tab? Then that is where it goes on.
    if (tab.opened && now.length + gone.length === 0) {
      return { ...done, ...(await this.#follow(tab.opened, tab)) };
    }
    // It asked the site for something, but shows nothing yet, or only took the old list away. Some
    // pages take their time for that, and an old list that is gone means that more is coming.
    const since = Date.now();
    const isHalf = () =>
      now.length === 0 &&
      (countOf(gone) > MOST_GONE
        ? Date.now() < since + LATE_MS
        : gone.length === 0 && Date.now() < since + LATE_SIGN_MS);
    while (!isQuick && loading.asked && isHalf() && !loading.movedOn && !page.isClosed()) {
      await sleep(100);
      if (!(await tab.isSame())) return this.#another(tab, done);
      ({ added, gone, now } = compare(seen.lines, await tab.remember()));
    }
    const info = await tab.info();
    if (!isQuick && loading.movedOn) return this.#another(tab, done);
    // Some sites show another page without loading one. Then the page says it shorter.
    const letters = [...added, ...gone].join('\n').length;
    if (letters > MOST_CHANGED && placeOf(page.url()) !== seen.at) {
      return { ...done, ...(await tab.look()) };
    }
    const isSame = !isQuick && now.length + gone.length === 0;
    return {
      ...done,
      ...info,
      ...this.#options.secrets.quiet({ added, gone, now }),
      ...(isSame && (await loading.isUntouched()) && { untouched: true }),
      notices: tab.news(),
    };
  }

  /** What was done led to another page, so that is the answer. Or to none, or its site is slow. */
  async #another(tab: Tab, done: Done): Promise<Change> {
    if (tab.loading.movedOn) await tab.settle();
    const isGone = tab.page.isClosed();
    if (!isGone && !tab.loading.isAway) return { ...done, ...(await tab.look()) };
    const look = `matcha ${commandIn(this.#options.name, `look ${tab.id}`)}`;
    const why = isGone
      ? 'The page closed this tab.'
      : `This was done, but the site has not answered yet. Do not do it twice. Look again in a moment: ${look}`;
    return { ...done, tab: tab.id, url: '', title: '', notices: [...tab.news(), why] };
  }

  /** The page in a tab that another one just opened. */
  async #follow(tab: Tab, from: Tab): Promise<Look> {
    await tab.page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {});
    await tab.settle();
    const seen = await tab.look();
    void this.#options.learning.arrive(tab);
    from.unsay(opens(tab.id));
    return {
      ...seen,
      notices: [
        `It opened a new tab, ${tab.id}. ${from.id} is still there.`,
        ...from.news(),
        ...seen.notices,
      ],
    };
  }

  /** Lists say more than people do: "33.8 oz  $49.00 (553 left)". */
  async #optionIn(options: string[], wanted: string): Promise<string> {
    // Hide first. Otherwise a wrong option would tell what is in the list.
    const { value } = hide(options, await this.#options.secrets.toHide());
    const option = pickFrom(value, wanted);
    if (option === undefined) throw notInList(wanted, value);
    return options[value.indexOf(option)] ?? option;
  }

  /** Picks from a list that the site made itself, and says what is different after all of that. */
  async #pick(tab: Tab, { ref, option }: Choosing, opens: Opens, ms = ACT_MS): Promise<Change> {
    const start = tab.seen?.lines ?? [];
    const list = await this.#openList(tab, ref, opens, option);
    const close = () => this.#act(tab, { do: 'click', ref }).catch(() => undefined);
    const picked = await this.#pressChoice(tab, option, list.scope, ms).catch(
      async (error: unknown) => {
        // Left open, it would lie over what comes next.
        if (list.brought) await close();
        throw error;
      },
    );
    // Where you can pick more than one, it stays open, and many sites only save when it closes.
    const isLeft = list.brought && !picked?.lines && (await this.#isOpen(tab, list.brought));
    const change = (isLeft && (await close())) || picked;
    const what = lineOf(start, ref)?.split(' [')[0];
    const notices = [...list.notices, ...(change?.notices ?? [])];
    if (change?.lines || change?.url === '') return { ...change, what, notices };
    const { added, gone, now } = compare(start, tab.seen?.lines ?? []);
    return {
      ...(await tab.info()),
      ...{ what, notices, hidden: [] },
      ...this.#options.secrets.quiet({ added, gone, now }),
    };
  }

  /** Is a list still there, a moment after something in it was picked? What was picked can look different now. */
  async #isOpen(tab: Tab, brought: string[]): Promise<boolean> {
    const isThere = () => {
      const here = new Set(refsIn(tab.seen?.lines ?? []));
      return brought.length > 1 && brought.filter((one) => !here.has(one)).length < 2;
    };
    if (!isThere()) return false;
    await sleep(CLOSING_MS);
    await tab.look();
    return isThere();
  }

  /**
   * Pressing it opens the list, or closes it when it was open already. What was on the page before that
   * is not in the list, also when it has the same name. `brought` is what is in a list that we opened.
   */
  async #openList(
    tab: Tab,
    ref: string,
    opens: Opens,
    option: string,
  ): Promise<{ scope: Scope; brought?: string[]; notices: string[] }> {
    if (opens === 'open') return { scope: { inside: ref }, notices: [] };
    const others = (lines: string[]) => refsIn(lines).filter((one) => one !== ref);
    const open = async () => {
      const not = refsIn(tab.seen?.lines ?? []);
      const change = await this.#act(
        tab,
        opens === 'press' ? { do: 'click', ref } : { do: 'type', ref, text: option, enter: false },
      );
      return { ...change, not };
    };
    let change = await open();
    const { notices } = change;
    const isShut = others(change.gone).length > 0 && others(change.added).length === 0;
    if (opens === 'press' && isShut) change = await open();
    if (change.lines) {
      throw new MatchaError('BAD_INPUT', 'That is no list. Pressing it opened another page.', {
        next: `look ${change.tab}`,
      });
    }
    // When nothing changed, it was open and stays open.
    const isNew = change.added.length + change.gone.length > 0;
    const brought = opens === 'press' && { brought: others(change.added) };
    return isNew ? { scope: { not: change.not }, ...brought, notices } : { scope: {}, notices };
  }

  /** Nothing, when it was picked already. */
  async #pressChoice(
    tab: Tab,
    option: string,
    scope: Scope,
    ms: number,
  ): Promise<Change | undefined> {
    for (let tries = 1; ; tries++) {
      const found = await tab.find(option, 'pick', ms, scope);
      if (!('ref' in found)) throw noChoice(option, found, scope);
      if (found.is === 'on') return undefined;
      try {
        return await this.#act(tab, { do: 'click', ref: found.ref });
      } catch (error) {
        if (!isStale(error) || tries === TRIES) throw error;
      }
    }
  }

  /**
   * Moves a cookie banner out of the way, the way that agrees to nothing. Everything else that
   * covers the thing is for the agent to decide about.
   */
  async #uncover(tab: Tab, thing: Thing, ref: string): Promise<void> {
    const look = () => coverOf(thing, tab.isItsFrame).catch(() => undefined);
    const cover = await look();
    if (!cover) return;
    if (cover.no) {
      const name = await cover.no.innerText().catch(() => '');
      await click(cover.no);
      tab.notices.push(
        `A question about cookies was in the way, so Matcha pressed "${name.trim()}".`,
      );
      return;
    }
    // A calendar can still be open under the field before.
    if (cover.isSmall) await pressBeside(thing).catch(() => {});
    // A loading sign goes away by itself, and so does a box that is just closing.
    else if (cover.buttons.length === 0) return;
    if (!(await look())) return;
    await sleep(CLOSING_MS);
    const still = await look();
    if (still) throw await this.#coveredBy(ref, still);
  }

  async #coveredBy(ref: string, { says, buttons }: Cover): Promise<MatchaError> {
    // Cut only after hiding. Cutting first could leave half a secret that nothing matches.
    const { secrets } = this.#options;
    const text = secrets.quiet(hide(says, await secrets.toHide()).value);
    const start = text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text;
    const listed = buttons.map(inQuotes).join(', ');
    const next = listed ? `Press one of these first: ${listed}.` : 'Try again in a moment.';
    return new MatchaError(
      'BAD_INPUT',
      `${ref} is covered by ${JSON.stringify(start || 'something without words')}. ${next}`,
    );
  }

  async #holds(ref: string, names: string[]): Promise<MatchaError> {
    const { secrets } = this.#options;
    const listed = hide(names, await secrets.toHide()).value.map((one) => {
      const text = secrets.quiet(one);
      return inQuotes(text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text);
    });
    return new MatchaError(
      'BAD_INPUT',
      `${ref} holds more than one: ${listed.join(', ')}. Press the one you mean.`,
    );
  }

  /** Where they are in the window, all at the same time. */
  async #pointsOf(tab: Tab, along: (string | Point)[]): Promise<Point[]> {
    const refs = along.filter((one) => typeof one === 'string');
    const things = await Promise.all(refs.map(async (ref) => [ref, await tab.thing(ref)] as const));
    const found = new Map<string, Point>();
    // The last one first. If all of them fit in the window, then the first is what stays in sight.
    for (const [ref, thing] of things.toReversed()) {
      await naming(ref, () => thing.scrollIntoViewIfNeeded({ timeout: ACT_MS }));
    }
    const { width, height } = tab.page.viewportSize() ?? { width: Infinity, height: Infinity };
    for (const [ref, thing] of things) {
      const box = await thing.boundingBox();
      const spot = await spotOn(thing);
      const [x, y] = [box?.width ?? 0, box?.height ?? 0].map((size) => size / 2);
      const { x: right = 0, y: down = 0 } = spot && 'x' in spot ? spot : { x, y };
      const at = { x: (box?.x ?? -1) + right, y: (box?.y ?? -1) + down };
      if (!box || at.x < 0 || at.y < 0 || at.x >= width || at.y >= height) {
        throw new MatchaError(
          'BAD_INPUT',
          `${ref} is not in the window together with the rest, so it can't be dragged there in one go. Drag to something between them first.`,
        );
      }
      found.set(ref, at);
    }
    return along.map((one) => (typeof one === 'string' ? (found.get(one) as Point) : one));
  }

  async #do(tab: Tab, action: Action): Promise<void> {
    const { page } = tab;
    tab.stir();
    if (action.do !== 'scroll') await tab.touch('ref' in action ? action.ref : undefined);
    switch (action.do) {
      case 'click':
        await use(tab, action.ref, async (thing) => {
          await this.#uncover(tab, thing, action.ref);
          const spot = await spotOn(thing);
          if (spot && 'names' in spot) throw await this.#holds(action.ref, spot.names);
          await click(thing, ACT_MS, spot).catch(async (error: unknown) => {
            // It was not clicked. Is it gone? Then this says so, and whoever knows its name can find the new one.
            const still = await tab.thing(action.ref);
            if (wasGone(error)) return click(still, ACT_MS, spot);
            const isCovered = /intercepts pointer events/.test(String(error));
            const cover =
              isCovered && (await coverOf(thing, tab.isItsFrame).catch(() => undefined));
            throw cover ? await this.#coveredBy(action.ref, cover) : error;
          });
        });
        break;
      case 'type':
        await use(tab, action.ref, async (field) => {
          this.#options.secrets.knows(action.text);
          await field.fill(action.text, { timeout: ACT_MS });
          if (action.enter) await pressEnter(page, field);
          else await hearKey(page);
        });
        break;
      case 'choose':
        await use(tab, action.ref, (list) => pickIn(list, action.option));
        break;
      case 'press':
        await tab.mustBeIts('focus');
        await this.#options.secrets.press(tab, action.key, () => press(page, action.key));
        break;
      case 'point':
        await tab.mustBeIts([action.at]);
        await pressAt(page, action.at);
        break;
      case 'drag': {
        const along = await this.#pointsOf(tab, action.along);
        await tab.mustBeIts(along);
        await dragAlong(page, along);
        break;
      }
      case 'scroll':
        await press(page, action.to === 'down' ? 'PageDown' : 'PageUp');
        break;
    }
  }
}

/** Can it send a form? */
const sends = (action: Action) =>
  action.do === 'click' ||
  (action.do === 'press' && action.key === 'Enter') ||
  (action.do === 'type' && action.enter === true);

/**
 * Stops when the thing goes away, like when the page draws it anew. Playwright would wait for it, and it never comes
 * back. Only for what can be done again: it may have worked right before that.
 */
async function whileThere(tab: Tab, ref: string, work: Promise<void>): Promise<void> {
  let isOver = false;
  const gone = async () => {
    for (;;) {
      await sleep(GONE_MS);
      if (isOver) return;
      await tab.isThere(ref);
    }
  };
  try {
    await Promise.race([work, gone()]);
  } finally {
    isOver = true;
    work.catch(() => {});
  }
}

/**
 * Runs inside the page. The options of a real list, or how to open one that the site made itself.
 * Nothing, when it is not a list.
 */
function listAt(element: Element): string[] | Opens | undefined {
  const it = element instanceof HTMLLabelElement ? (element.control ?? element) : element;
  if (it instanceof HTMLSelectElement) return [...it.options].map((one) => one.label.trim());
  if (it.matches('[role=listbox], [role=menu], [role=tree], [role=radiogroup]')) return 'open';
  const isTyped = it.matches('input:not([readonly]), textarea:not([readonly])');
  if (!isTyped && !(it as HTMLElement).isContentEditable) return 'press';
  return it.matches('[role=combobox], [aria-autocomplete]') ? 'type' : undefined;
}

/** Says what a list has, when that is not what someone asked for. */
function notInList(wanted: string, all: string[]): MatchaError {
  const close = all.filter((one) => one.toLowerCase().includes(wanted.toLowerCase()));
  const some = (close.length > 0 ? close : all).map(inQuotes);
  let count = 0;
  for (let letters = 0; count < some.length && letters < MOST_LISTED; count++) {
    letters += some[count]?.length ?? 0;
  }
  const more = some.length > count ? `, and ${some.length - count} more` : '';
  const listed = some.length > 0 ? `It has: ${some.slice(0, count).join(', ')}${more}` : '';
  const why = close.length > 1 ? 'could be more than one option' : 'is not in the list';
  return new MatchaError(
    'BAD_INPUT',
    `${JSON.stringify(wanted)} ${why}. ${listed || 'It shows nothing to pick'}.`,
  );
}

/** Why nothing was picked from a list that the site made itself. */
function noChoice(wanted: string, found: Exclude<Target, { ref: string }>, { not, inside }: Scope) {
  const say = (problem: string) =>
    new MatchaError('BAD_INPUT', `${JSON.stringify(wanted)} ${problem}`);
  if ('off' in found) return say("is in the list, but it can't be picked right now.");
  if ('many' in found) {
    return say(
      `is there ${found.refs.length} times. Press the right one: ${found.refs.join(', ')}.`,
    );
  }
  if (not || inside) return notInList(wanted, found.close);
  return say('is nowhere to pick. Pressing that opened no list.');
}

/** Which way the column is sorted that this is the head of. Nothing else on a page shows it. */
async function orderOf(tab: Tab, ref: string): Promise<string | undefined> {
  if (tab.page.isClosed()) return undefined;
  const sorted = (one: Element) => one.closest('[aria-sort]')?.getAttribute('aria-sort');
  const said = await soon(
    tab.ask(ref, sorted).catch(() => undefined),
    FRAME_MS,
    undefined,
  );
  if (said === 'ascending') return 'lowest or A first';
  return said === 'descending' ? 'highest or Z first' : undefined;
}

/** Some of Chromium's own boxes take every click, and are not in the page. So wiggle the mouse. */
async function hears(page: Page): Promise<boolean> {
  const heard = framesOf(page).map((frame) =>
    frame
      .evaluate(
        (ms) =>
          new Promise<boolean>((resolve) => {
            addEventListener('mousemove', () => resolve(true), { capture: true, once: true });
            setTimeout(resolve, ms, false);
          }),
        WIGGLE_MS,
      )
      // It is moving to another page, so it did hear us.
      .catch(() => true)
      .then((isHeard) => isHeard || Promise.reject(new Error('Nothing.'))),
  );
  const first = Promise.any(heard).catch(() => false);
  for (const at of [3, 4, 5, 6]) {
    await page.mouse.move(at, at);
    if (await Promise.race([first, sleep(WIGGLE_MS / 5, false)])) return true;
  }
  return soon(first, WIGGLE_MS, false);
}

async function use(tab: Tab, ref: string, work: (thing: Thing) => Promise<unknown>) {
  const thing = await tab.thing(ref);
  try {
    await naming(ref, () => work(thing));
  } finally {
    // Otherwise the page keeps it for ever, also when it is not there any more.
    void thing.dispose().catch(() => {});
  }
}

/** Explains why an action could not happen, without Playwright's long logs. */
async function naming(ref: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (error instanceof MatchaError) throw error;
    if (wasGone(error)) throw stale(ref);
    const message = error instanceof Error ? error.message : String(error);
    const covered = /<([^>]{1,80})>.* intercepts pointer events/.exec(message)?.[1];
    if (covered) throw new MatchaError('BAD_INPUT', `${ref} is covered by something: <${covered}>`);
    const why = /type "file"/.test(message)
      ? 'It takes a file, so use "upload".'
      : /not an? <(input|select)>|not a <select>|Element is not an/.test(message)
        ? 'It is the wrong kind of thing for that. "type" is for fields, "choose" for drop-down lists, and "click" for the rest.'
        : /not enabled/.test(message)
          ? 'It is switched off.'
          : /is inert/.test(message)
            ? 'The page has switched off that part of it. Something else may have to be closed first.'
            : /not visible|outside of the viewport/.test(message)
              ? 'It can not be seen.'
              : firstLine(error);
    throw new MatchaError('BAD_INPUT', `Could not use ${ref}. ${why}`);
  }
}
