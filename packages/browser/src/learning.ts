import { setTimeout as sleep } from 'node:timers/promises';
import {
  type Control,
  kindAt,
  moveFrom,
  type PageKind,
  readBlanks,
  type SiteMap,
  type Step,
  say,
  teachData,
  teachIn,
  valuesIn,
  withMove,
} from '@matcha/blanks';
import { lineOf, type Moved, type Taught, type Watched } from '@matcha/core';
import { checkAddress } from '@matcha/courier';
import { type Action, MatchaError, sameSite } from '@matcha/protocol';
import type { Locator, Page } from 'playwright-core';
import { ACT_MS, click, hearKey, press, pressEnter } from './hands.ts';
import { plainAddress, type Reader } from './reader.ts';
import type { Secrets } from './secrets.ts';
import { steady } from './steady.ts';
import { firstLine, LOAD_MS, type Tab } from './tab.ts';
import type { Trail } from './trail.ts';

/** Bigger answers are not what a page shows. */
const MOST_DATA = 3_000_000;
/** More things than this that say the same can't be told apart. */
const MOST_ALIKE = 40;
/** Finding something again is worth less than the time an agent waits for it. */
const AGAIN_MS = 500;

interface Options {
  reader: Reader;
  secrets: Secrets;
  allowPrivate: boolean;
  /** Remember what is done here, to learn how to do it again. Off where it should leave no trace. */
  learns: boolean;
}

/** Learns from what an agent says and does in its tabs, and does it again when asked. */
export class Learning {
  readonly #options: Options;
  readonly #reader: Reader;

  constructor(options: Options) {
    this.#options = options;
    this.#reader = options.reader;
  }

  /** Learns where these are on a tab. A value like "@e3" points at something. */
  async teach(tab: Tab, map: SiteMap, given: Record<string, string[]>): Promise<Taught> {
    await tab.ready();
    const { page } = tab;
    const refs = Object.values(given).flatMap((values) =>
      values.flatMap((value) => /^@((?:f\d+)?e\d+)$/.exec(value)?.[1] ?? []),
    );
    const marks = await Promise.all(
      refs.map(async (ref) => {
        const handle = await tab.hold(ref);
        if ((await handle.ownerFrame()) === page.mainFrame()) return handle;
        throw new MatchaError(
          'NOT_SUPPORTED',
          `${ref} is on a page inside this page. Open that one by itself, and teach it there.`,
          { next: `html ${tab.id} ${ref}` },
        );
      }),
    );
    const { page: now, marked } = await this.#reader.take(page, marks);
    const pointed = new Map(refs.map((ref, index) => [`@${ref}`, marked[index] ?? -1]));
    const told = Object.fromEntries(
      Object.entries(given).map(([name, values]) => {
        const at = pointed.get(values[0] ?? '');
        return [name, at === undefined ? values : [{ piece: at }]];
      }),
    );
    const today = new Date().toISOString().slice(0, 10);
    const lesson = teachIn(map, now, told, today);
    const { learned, absent, vague, few, unpicked } = lesson;
    const names = learned.filter((name) => Object.hasOwn(lesson.kind.blanks, name));
    const said = readBlanks(now, lesson.kind.blanks, names);
    const isSaid = (other: typeof now, blanks = lesson.kind.blanks) =>
      JSON.stringify(readBlanks(other, blanks, names)) === JSON.stringify(said);

    let { kind } = lesson;
    if (names.length > 0) {
      const isFirst = Object.keys(kind.blanks).length === names.length;
      const finished =
        (isFirst || kind.finished) && (await this.#reader.sent(page.url(), (sent) => isSaid(sent)));
      const values = kind.examples[0]?.values ?? {};
      const data = finished ? undefined : await this.#dataFor(tab, kind, now, values, today);
      const { data: _, ...rest } = kind;
      kind = { ...rest, finished, ...(data && { data }) };
    }
    const moves: Moved[] = [];
    const past = await tab.trail.since(now.address);
    if (past) {
      for (const name of names) {
        const moved = moveOf(kind, name, past, said.values);
        if (moved?.move && isEqual(moved.to, await this.#again(kind, now.address, name))) {
          kind = withMove(kind, name, moved.move) ?? kind;
          moves.push({ name, from: moved.from, to: moved.to });
        }
      }
      if (moves.length > 0) tab.trail.restart(now.address, now);
    }
    const lessons = Object.fromEntries(
      names.map((name) => [name, kind.blanks[name]?.lessons ?? 1]),
    );
    return {
      kind,
      old: lesson.old,
      learned,
      lessons,
      absent,
      vague,
      few,
      unpicked,
      moves,
      values: said.values,
    };
  }

  /** Which of the page's own requests said the same? Asked again, it has to say it again. */
  async #dataFor(
    tab: Tab,
    kind: PageKind,
    page: Parameters<typeof teachData>[1],
    values: Record<string, string[]>,
    today: string,
  ) {
    const { host } = new URL(page.address);
    const replies = tab.requests.filter(
      ({ from, request, response }) =>
        from === tab.page.url() &&
        request.method() === 'GET' &&
        ['xhr', 'fetch'].includes(request.resourceType()) &&
        response?.status() === 200 &&
        /json/.test(response.headers()['content-type'] ?? '') &&
        sameSite(new URL(request.url()).host, host),
    );
    const found = await Promise.all(
      replies.map(async ({ request, response }) => {
        const body = await response?.text().catch(() => undefined);
        if (!body || body.length > MOST_DATA) return undefined;
        const reply = await this.#reader.readData(request.url(), body);
        const data = reply && teachData(kind, page, values, today, reply);
        return data && { data, address: request.url() };
      }),
    );
    const all = found.filter((one) => one !== undefined);
    const size = ({ data }: (typeof all)[number]) => Object.keys(data.blanks).length;
    const [best] = all.toSorted((a, b) => size(b) - size(a));
    if (!best) return undefined;
    const again = await this.#reader.data(best.address).catch(() => undefined);
    const names = Object.keys(best.data.blanks);
    const reading = again && readBlanks(again, best.data.blanks, names);
    const isSame =
      reading &&
      names.every((name) =>
        (values[name] ?? []).every((value) =>
          [reading.values[name], ...reading.rows.map((row) => row[name])].some(
            (one) => typeof one === 'string' && isEqual(one, value),
          ),
        ),
      );
    return isSame ? best.data : undefined;
  }

  /** Did what the agent just did in this tab change a blank, for good? Then this is how. */
  async watch(tab: Tab, map: SiteMap): Promise<Watched | undefined> {
    await tab.ready();
    const address = tab.page.url();
    const past = await tab.trail.since(plainAddress(address));
    const kind = kindAt(map, address);
    const names = Object.entries(kind?.blanks ?? {}).flatMap(([name, { rows }]) =>
      rows ? [] : [name],
    );
    if (!past || !kind || names.length === 0) return undefined;
    const { page: now } = await this.#reader.take(tab.page);
    const { values } = readBlanks(now, kind.blanks, names);
    let next = kind;
    const moves: Moved[] = [];
    const unclear: string[] = [];
    const unsaved: Moved[] = [];
    for (const name of names) {
      const moved = moveOf(kind, name, past, values);
      if (!moved) continue;
      const again = await this.#again(kind, address, name);
      if (!isEqual(moved.to, again)) {
        if (again) unsaved.push({ name, from: again, to: moved.to });
        continue;
      }
      if (!moved.move) unclear.push(name);
      const taught = moved.move && withMove(next, name, moved.move);
      if (taught) moves.push({ name, from: moved.from, to: moved.to });
      next = taught ?? next;
      tab.trail.restart(plainAddress(address), now);
    }
    const isNews = moves.length + unclear.length + unsaved.length > 0;
    return isNews ? { kind: next, moves, unclear, unsaved } : undefined;
  }

  /** A field that was only filled in shows its new value too. So look again, the way anyone would. */
  async #again(kind: PageKind, address: string, name: string): Promise<string> {
    const visit = { address, kinds: [{ ...kind, data: undefined }], values: {}, names: [name] };
    const found = await this.#reader.read(visit).catch(() => undefined);
    return found?.values[name] ?? '';
  }

  /** Does these steps, each one once. It stops at the first that does not work. */
  async perform(tab: Tab, steps: Step[]): Promise<{ did: string[]; problem?: string }> {
    await tab.ready();
    const { host } = new URL(tab.page.url());
    tab.trail.end();
    const did: string[] = [];
    for (const step of steps) {
      try {
        await tab.loading.watch();
        await this.#take(tab, step, host);
      } catch (error) {
        return { did, problem: `Could not ${say(step)}. ${firstLine(error)}` };
      }
      did.push(say(step));
      await tab.settle();
      if (tab.loading.isAway) return { did, problem: 'The site has not answered yet.' };
    }
    return { did };
  }

  async #take(tab: Tab, step: Step, host: string): Promise<void> {
    const { page } = tab;
    if (step.do === 'press') {
      return this.#options.secrets.press(tab, step.key, () => press(page, step.key));
    }
    if (step.do === 'go') {
      const url = new URL(step.to, page.url());
      if (url.host !== host) throw new Error('That is another site.');
      const address = checkAddress(url.href, this.#options.allowPrivate);
      await steady(() => page.goto(address, { waitUntil: 'domcontentloaded', timeout: LOAD_MS }));
      return;
    }
    let found = await this.#findControl(page, step.on);
    for (const end = Date.now() + ACT_MS; !found && Date.now() < end; ) {
      await sleep(200);
      found = await this.#findControl(page, step.on);
    }
    if (!found) throw new Error('It is not on the page.');
    if (step.do === 'click') await click(found);
    else if (step.do === 'choose') {
      await found.selectOption({ label: step.option }, { timeout: ACT_MS });
    } else {
      await found.fill(step.text, { timeout: ACT_MS });
      if (step.enter) await pressEnter(page, found);
      else await hearKey(page);
    }
  }

  /** Something that can be used again on the next page: the only one that says this. */
  async #findControl(
    page: Page,
    { role, name, at, copies }: Control,
  ): Promise<Locator | undefined> {
    const by = (text: string | RegExp) =>
      page
        .getByRole(role as Role, name ? { name: text, exact: true } : {})
        .filter({ visible: true });
    let all = by(name);
    if (copies) return (await all.count()) > 0 ? all.first() : undefined;
    if (name && (await all.count()) === 0)
      all = by(new RegExp(`^\\s*${literally(name)}\\s*$`, 'i'));
    const count = await all.count();
    if (count < 2 || !at || count > MOST_ALIKE) return count === 1 ? all : undefined;
    const handles = await all.elementHandles();
    const { page: now, marked } = await this.#reader.take(page, handles);
    const places = marked.map((piece) => now.place('near', piece));
    const index = places.indexOf(at);
    return index >= 0 && places.lastIndexOf(at) === index ? all.nth(index) : undefined;
  }

  /** The same action, said in a way that works on another page too. Undefined when there is none. */
  async stepFor(tab: Tab, action: Action): Promise<Step | undefined> {
    if (!this.#options.learns) return undefined;
    if (action.do === 'press') return action.key.length > 1 ? action : undefined;
    // A place in the window is another thing tomorrow.
    if (!('ref' in action)) return undefined;
    const { page } = tab;
    const line = lineOf(tab.seen?.lines ?? [], action.ref) ?? '';
    const [, role, quoted] = /^\s*([\w-]+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(line) ?? [];
    if (!role) return undefined;
    try {
      const name = quoted ? (JSON.parse(quoted) as string) : '';
      const target = await (await tab.thing(action.ref)).elementHandle({ timeout: AGAIN_MS });
      if (!target || (await target.ownerFrame()) !== page.mainFrame()) return undefined;
      const isIt = async (on: Control) => {
        const found = await this.#findControl(page, on);
        return found?.evaluate((element, other) => element === other, target, {
          timeout: AGAIN_MS,
        });
      };
      let on: Control = { role, name };
      if (!(await isIt(on))) {
        const { page: now, marked } = await this.#reader.take(page, [target]);
        const at = now.place('near', marked[0] ?? -1);
        const exact = { ...on, ...(at && { at }) };
        if (await isIt(exact)) on = exact;
        else if (action.do === 'choose') on = { ...on, copies: true };
        else return undefined;
      }
      if (action.do === 'click') return { do: 'click', on };
      if (action.do === 'choose') return { do: 'choose', on, option: action.option };
      return { do: 'type', on, text: action.text, enter: action.enter };
    } catch {
      return undefined;
    }
  }

  /** Several lists called "Theme" are copies of one when they all show what was picked in one. */
  async isClear({ page }: Tab, step: Step | undefined): Promise<boolean> {
    if (step?.do !== 'choose' || !step.on.copies) return true;
    const { role, name } = step.on;
    const picked = await page
      .getByRole(role as Role, { name, exact: true })
      .evaluateAll((lists) =>
        lists.map((one) => (one as HTMLSelectElement).selectedOptions?.[0]?.text ?? ''),
      )
      .catch(() => []);
    return picked.length > 1 && picked.every((one) => isEqual(one, step.option));
  }

  /** Remembers what a page says before anything is done there, to see later what changed. */
  async arrive({ page, trail }: Tab): Promise<void> {
    if (!this.#options.learns || page.isClosed() || !/^https?:/.test(page.url())) return;
    await trail.arrive(plainAddress(page.url()), async () => {
      return (await this.#reader.take(page)).page;
    });
  }
}

/** What was done, when it gave a blank another value. */
function moveOf(
  kind: PageKind,
  name: string,
  past: NonNullable<Awaited<ReturnType<Trail['since']>>>,
  now: Record<string, string>,
) {
  const names = Object.keys(kind.blanks).filter((one) => !kind.blanks[one]?.rows);
  const before = readBlanks(past.page, kind.blanks, names).values;
  const [from, to] = [before[name], now[name]];
  if (from === undefined || to === undefined || isEqual(from, to)) return undefined;
  const known = { ...valuesIn(kind.address, past.page.address), ...before };
  return { name, from, to, move: past.steps && moveFrom(past.steps, { from, to, known }) };
}

type Role = Parameters<Page['getByRole']>[0];

const isEqual = (one: string, other: string) =>
  one.trim().toLowerCase() === other.trim().toLowerCase();

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
