import { usageOf } from '@matcha/manifest';
import {
  type Action,
  checkSites,
  commandIn,
  finishAddress,
  type InputOf,
  isDone,
  isOperation,
  MAIN,
  MatchaError,
  type OperationName,
  type OutputOf,
  operations,
  originOf,
  parseAddress,
  pointIn,
  type RequestInfo,
  type RequestOf,
  type SecretInfo,
  sameSite,
  siteCovers,
} from '@matcha/protocol';
import { Asks, infoOf, randomId } from './asks.ts';
import { runAutomation } from './automation.ts';
import { Blanks } from './blanks.ts';
import { doSteps } from './do.ts';
import { downloadAll } from './downloads.ts';
import { heldBy, hideRandom, namesIn, type ToHide, toHideOf } from './hide.ts';
import { keepShortcut } from './keeping.ts';
import { Live } from './live.ts';
import { Manifests } from './manifests.ts';
import { checkNamed, isDrawing, isRef, isTab, noTab } from './names.ts';
import { brief, fitting, NO_CHANGE, narrow, START_OF_PAGE, startOf } from './outline.ts';
import { noPassword, PersonDoor } from './person.ts';
import {
  type Change,
  type Courier,
  type Environment,
  type EnvironmentStore,
  type Kept,
  type Look,
  type ManifestStore,
  type Place,
  type Principal,
  type Program,
  type Room,
  type Runner,
  type RunnerHost,
  type Secret,
  type SiteMaps,
  secretInfo,
  type Timeline,
  type Vault,
  type VaultDesk,
} from './ports.ts';
import { eyesOf, readForEach } from './reading.ts';
import { runShortcut } from './shortcuts.ts';
import { type SigningIn, signIn, signUp, usageOfWay } from './signing.ts';
import { act, checkPlace, seenAs } from './steps.ts';
import { doForEach } from './table.ts';

const IDLE_MS = 30 * 60_000;
/** Not while a person is using the tab. What writes is not in here, because none of that is. */
const ALSO_MOVE = ['go', 'back', 'close', 'scroll', 'download'];
/** After a login was refused, nobody tries it again by themselves for this long. */
const REFUSED_MS = 60 * 60_000;
const PASSWORD_LETTERS = 24;
/** In what someone hears about a site. */
const MOST_SHORTCUTS = 10;
/** How much of a new page to show at once. Enough for most, and "look" gives the rest. */

export interface Parts {
  environments: EnvironmentStore;
  runners: RunnerHost;
  vault: Vault;
  /** The same vault, for the person it belongs to. */
  desk: VaultDesk;
  maps: SiteMaps;
  manifests: ManifestStore;
  timeline: Timeline;
  courier: Courier;
  /** Where automations run. Nobody has checked their code. */
  room: Room;
  /** Turns a path, like /vault, into an address that a person can open. */
  linkFor: (path: string) => string;
  /** Browsers nobody used for this long are saved and stopped. */
  idleMs?: number | undefined;
}

type Handlers = {
  [N in OperationName]: (who: Principal, input: InputOf<N>) => Promise<OutputOf<N>>;
};

/** The gateway: who may do what, which way to try, and what gets logged. */
export class Matcha {
  /** The other way in, for the rare moment a person has to help. */
  readonly person: PersonDoor;
  readonly #parts: Parts;
  readonly #blanks: Blanks;
  readonly #manifests: Manifests;
  readonly #asks = new Asks();
  readonly #live = new Map<string, Promise<Live>>();
  readonly #idle = new Map<string, ReturnType<typeof setTimeout>>();
  /** How many commands each browser is busy with. One for a long table can take longer than any rest. */
  readonly #busy = new Map<string, number>();
  /** Logins that did not work, and when. */
  readonly #refused = new Map<string, number>();
  /**
   * The only-me environments that their person let in. The vault opens as a whole, but a yes to one
   * job is not a yes to an earlier one.
   */
  readonly #unlocked = new Set<string>();
  /** Locks the only-me vault when nobody used it for a while. */
  readonly #locking = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(parts: Parts) {
    this.#parts = parts;
    this.#manifests = new Manifests(parts.manifests);
    this.#blanks = new Blanks({
      maps: parts.maps,
      runner: (tenant, env) => this.#runner(tenant, env),
      isOnlyMe: async (tenant, env) => (await this.#find(tenant, env))?.only_me === true,
      signInAgain: (...args) => this.#signInAgain(...args),
      loginFor: (...args) => this.#loginFor(...args),
    });
    this.person = new PersonDoor({
      asks: this.#asks,
      desk: parts.desk,
      vault: parts.vault,
      environments: (tenant) => this.#environments(tenant),
      runner: (tenant, env) => this.#runner(tenant, env),
      isLent: async (tenant, env) => (await this.#live.get(keyOf(tenant, env)))?.isLent ?? false,
      lend: async (tenant, env, tab, left) => (await this.#open(tenant, env)).lend(tab, left),
      takeBack: async (tenant, env) => (await this.#live.get(keyOf(tenant, env)))?.takeBack(),
      unlock: (tenant, env, open) => this.#unlock(tenant, env, open),
      lock: (tenant) => this.#lock(tenant),
      log: (tenant, call, target, env) =>
        parts.timeline.add({
          ...{ at: new Date().toISOString(), tenant, agent: 'person', call, result: 'ok', ms: 0 },
          ...(target && { target }),
          ...(env && { env }),
        }),
    });
  }

  /** The agent's way in. The command line, HTTP, MCP and tests all come through here. */
  async call<N extends OperationName>(
    who: Principal,
    name: N,
    request: RequestOf<N>,
  ): Promise<OutputOf<N>>;
  async call(who: Principal, name: string, request: unknown): Promise<unknown>;
  async call(who: Principal, name: string, request: unknown): Promise<unknown> {
    const started = Date.now();
    let result = 'ok';
    let what: string | undefined;
    const isDoneWith = this.#isBusy(keyOf(who.tenant, envOf(request)));
    try {
      const { what: used, ...output } = (await this.#run(who, name, request)) as { what?: string };
      what = used;
      if (!isDone(output)) result = 'NOT_DONE';
      return output;
    } catch (error) {
      const known = error instanceof MatchaError;
      result = known ? error.code : 'INTERNAL';
      if (known) throw inEnvironment(error, request);
      throw new MatchaError('INTERNAL', 'Something went wrong inside Matcha.', { cause: error });
    } finally {
      isDoneWith();
      await this.#parts.timeline.add({
        at: new Date().toISOString(),
        tenant: who.tenant,
        agent: who.agent,
        call: isOperation(name) ? name.replace('.', ' ') : 'unknown',
        ...describe(name, request, what),
        result,
        ms: Date.now() - started,
      });
    }
  }

  /** Starts a browser before anyone asks for it, so that the first command need not wait. */
  async prepare(tenant: string, env: string): Promise<void> {
    await this.#runner(tenant, env);
  }

  /** The secrets that a program from `exec` may use at this moment, values included. */
  async secretsFor({ tenant, env }: Program): Promise<Secret[]> {
    const environment = await this.#exists(tenant, env);
    await this.#notLocked(environment);
    return this.#parts.vault.granted(tenant, environment);
  }

  /** Saves and stops every browser. */
  async stop(): Promise<void> {
    for (const timer of [...this.#idle.values(), ...this.#locking.values()]) clearTimeout(timer);
    const live = [...this.#live.values()];
    await Promise.allSettled(live.map(async (one) => this.#stop(await one)));
  }

  async #run(who: Principal, name: string, request: unknown): Promise<unknown> {
    if (!isOperation(name)) throw new MatchaError('NOT_FOUND', `There is no command ${name}.`);
    const operation = operations[name];
    const parsed = operation.input.safeParse(request);
    if (!parsed.success) {
      const problems = parsed.error.issues.map(
        (i) => `${i.path.join('.') || 'input'}: ${i.message}`,
      );
      throw new MatchaError('BAD_INPUT', problems.join('\n'));
    }
    if (operation.kind === 'write' && who.may !== 'act') throw onlyReads();
    const input = parsed.data as { env?: string; tab?: string };
    if (input.env && !mayUse(who, input.env)) {
      throw new MatchaError('NOT_ALLOWED', `This key can't use the environment ${input.env}.`, {
        next: 'status',
      });
    }
    const moves = operation.kind === 'write' || ALSO_MOVE.includes(name);
    if (moves && input.env && input.tab) {
      const held = this.#asks.holds(who.tenant, input.env, input.tab);
      if (held) {
        throw new MatchaError('PERSON_BUSY', 'A person is using this tab right now.', {
          next: `answer ${held.id}`,
        });
      }
    }
    if (input.env && !worksLocked(name, parsed.data)) {
      await this.#mustBeOpen(await this.#find(who.tenant, input.env));
    }
    const handler = this.#handlers[name] as (who: Principal, input: unknown) => Promise<unknown>;
    return handler(who, input);
  }

  readonly #handlers: Handlers = {
    status: async (who) => {
      const all = await this.#parts.environments.list(who.tenant);
      const mine = all.filter(({ id }) => mayUse(who, id));
      return {
        environments: await Promise.all(
          mine.map(async ({ id, temporary = false, only_me = false }) => {
            const live = await this.#live.get(keyOf(who.tenant, id))?.catch(() => undefined);
            const runner = await live?.now();
            const tabs = (await runner?.tabs()) ?? [];
            const info = { env: id, temporary, only_me, open: runner !== undefined, tabs };
            return live?.isLent ? { ...info, open: true, with_person: true } : info;
          }),
        ),
        asks: this.#asks
          .list(who.tenant)
          .filter((ask) => ask.state === 'waiting' && mayUse(who, ask.env))
          .map(infoOf),
      };
    },
    log: async (who, { env, count }) => {
      const which = env ? [env] : who.environments;
      const events = await this.#parts.timeline.last(who.tenant, which, count + 1);
      return { events: events.slice(-count), more: events.length > count };
    },

    open: async (who, { env, url, ...part }) =>
      this.#pointing(who, env, start(await (await this.#runner(who.tenant, env)).open(url), part)),
    go: async (who, { env, tab, url, ...part }) =>
      this.#pointing(
        who,
        env,
        start(await (await this.#runner(who.tenant, env)).go(tab, url), part),
      ),
    back: async (who, { env, tab }) => start(await (await this.#runner(who.tenant, env)).back(tab)),
    close: async (who, { env, tab }) => {
      await (await this.#runner(who.tenant, env)).close(tab);
      return {};
    },

    look: async (who, { env, tab, ...part }) =>
      start(await (await this.#runner(who.tenant, env)).look(tab), part, fitting),
    wait: async (who, { env, tab, text, seconds }) =>
      (await this.#runner(who.tenant, env)).wait(tab, text, seconds * 1000),
    do: async (who, { env, ...input }) => {
      if (input.each !== undefined) {
        const siteFor = (...where: [string, string[]]) =>
          this.#manifests.siteFor(who.tenant, ...where);
        const runner = await this.#runner(who.tenant, env);
        if (input.want.length === 0) return doForEach(runner, { siteFor }, input);
        const eyes = eyesOf(
          (blanks, tab) => this.#blanks.learn(who, { env, tab, blanks }),
          (url, names) => this.#blanks.read(who, { env, urls: [url], names, max: 0 }),
        );
        return readForEach(runner, { siteFor }, eyes, input);
      }
      checkAlone(input);
      const done = await doSteps(await this.#runner(who.tenant, env), input);
      const learned = await this.#blanks.watch(who, env, done);
      const all = { ...done, notices: [...done.notices, ...learned] };
      return isTab(input.tab) || !done.tab ? all : this.#pointing(who, env, all);
    },
    run: async (who, { env, code, ...input }) => {
      const known = (address: string) => this.#manifests.shortcuts(who.tenant, address);
      const runner = await this.#runner(who.tenant, env);
      if (code === undefined) return runShortcut(runner, known, input);
      return runAutomation({ runner, known, room: this.#parts.room }, { ...input, code });
    },
    keep: async (who, { env, ...input }) => {
      needsAll(who, 'change manifests');
      const kept = await keepShortcut(
        await this.#runner(who.tenant, env),
        {
          siteFor: (...where) => this.#manifests.siteFor(who.tenant, ...where),
          called: (...one) => this.#manifests.shortcutCalled(who.tenant, ...one),
          keep: (...one) => this.#manifests.keep(who.tenant, ...one),
        },
        input,
      );
      return { ...kept, what: kept.site };
    },
    click: async (who, input) => {
      // A passkey that could not be saved would lock its owner out, so check that first.
      if (input.passkey) await this.#mine(who.tenant, input.env, input.passkey);
      const at = pointIn(input.ref);
      return this.#act(who, input, at ? { do: 'point', at } : { do: 'click', ref: input.ref });
    },
    drag: (who, input) =>
      this.#act(who, input, { do: 'drag', along: input.places.map((one) => pointIn(one) ?? one) }),
    type: (who, input) => {
      const { ref, text, enter } = input;
      checkNamed(text);
      const [secret] = namesIn(text);
      if (secret) {
        throw new MatchaError('BAD_INPUT', 'Typing does not put in secrets, but "fill" does.', {
          next: `fill ${input.tab} ${ref} ${secret}`,
        });
      }
      return this.#act(who, input, { do: 'type', ref, text, enter });
    },
    choose: (who, input) => {
      const { ref, option } = input;
      return this.#act(who, input, { do: 'choose', ref, option });
    },
    press: (who, input) => this.#act(who, input, { do: 'press', key: input.key }),
    scroll: (who, input) => this.#act(who, input, { do: 'scroll', to: input.to }),
    upload: async (who, { env, tab, ref, files }) => {
      const change = await (await this.#runner(who.tenant, env)).upload(tab, ref, files);
      const names = files.map(({ name }) => name).join(', ');
      return changed({ ...change, what: names });
    },
    download: async (who, { env, ...input }) => {
      if (input.refs.length > 0 && who.may !== 'act') throw onlyReads();
      const { look, ...done } = await downloadAll(await this.#runner(who.tenant, env), input);
      return { ...done, ...(look && { look: changed(look) }) };
    },
    screenshot: async (who, { env, tab: where, ref }) => {
      checkPlace(where);
      const runner = await this.#runner(who.tenant, env);
      const opened = isTab(where) ? undefined : await runner.open(where);
      const tab = opened?.tab ?? where;
      const isSure = ref === undefined || isRef(ref) || isDrawing(ref);
      const part = isSure ? ref : await seenAs(runner, tab, ref);
      const { picture, hidden, ...seen } = await runner.screenshot(tab, part);
      const size = Math.floor((picture.length * 3) / 4);
      const files = [{ name: `${tab}.png`, data: picture, size, hidden }];
      return { ...seen, files, notices: [...(opened?.notices ?? []), ...seen.notices] };
    },
    html: async (who, { env, tab, ref, max }) => {
      const { inside, html } = await (await this.#runner(who.tenant, env)).html(tab, ref);
      return { inside, html: html.slice(0, max), left_out: Math.max(0, html.length - max) };
    },
    network: async (who, { env, tab, request, find, all, max }) => {
      const runner = await this.#runner(who.tenant, env);
      if (request) {
        const { body, ...one } = await runner.requestOf(tab, request);
        const left_out = Math.max(0, body.length - max);
        return { requests: [one], body: body.slice(0, max), left_out };
      }
      const every = (await runner.requests(tab, find)).filter(
        ({ type, ...one }) => all || isFound(one) || ['document', 'xhr', 'fetch'].includes(type),
      );
      // Data with the words in it is a better answer than an address that has them too.
      const isIt = every.some(isFound)
        ? isFound
        : ({ url }: RequestInfo) => url.toLowerCase().includes((find ?? '').toLowerCase());
      const requests = every.filter(isIt);
      return { requests: requests.slice(-100), left_out: Math.max(0, requests.length - 100) };
    },

    at: (who, input) => this.#blanks.at(who, input),
    read: (who, input) => this.#blanks.read(who, input),
    learn: (who, input) => this.#blanks.learn(who, input),
    map: (who, input) => this.#blanks.map(who, input),

    censor: async (who, { site, things }) => {
      needsAll(who, 'change manifests');
      const done = await this.#manifests.censor(who.tenant, site, things);
      return { ...done, what: things.join(', ') };
    },
    manifest: async (who, { site }) => ({
      manifests: await this.#manifests.list(who.tenant, site),
    }),
    'manifest.set': async (who, { code }) => {
      needsAll(who, 'change manifests');
      const done = await this.#manifests.set(who.tenant, code);
      return { ...done, what: done.site };
    },

    secrets: async (who, { env, tag }) => {
      const { vault } = this.#parts;
      const all = await vault.list(who.tenant);
      const has = ({ tags = [] }: SecretInfo) => !tag || tags.includes(tag);
      const place = await this.#place(who.tenant, env);
      const isOnlyMe = place.only_me === true;
      const mayShare = (item: Kept) => who.environments === 'all' && !item.only_me && !isOnlyMe;
      const isThere = async () => (await vault.onlyMe(who.tenant)) !== 'none';
      const [here, others] = [
        usableIn(place, all),
        all.filter((item) => mayShare(item) && !item.environments.includes(env)),
      ];
      if (tag && ![...here, ...others].some(has)) {
        const known = tagsOf([...here, ...others]).join(', ');
        throw new MatchaError(
          'NOT_FOUND',
          `No secret here has the tag ${tag}. ${known ? `There is: ${known}.` : 'None has a tag.'}`,
          { next: 'secrets' },
        );
      }
      return {
        secrets: here.filter(has),
        elsewhere: others.filter(has).map(({ name, sites }) => ({ name, sites })),
        only_me: isOnlyMe ? ('here' as const) : (await isThere()) ? 'elsewhere' : 'none',
      };
    },
    vault: async (who) => ({ link: (await this.#links(who))('/vault') }),
    'sign-in': async (who, { env, ...how }) => {
      await this.#mayBeElsewhere(who, env, how.secret);
      const runner = await this.#runner(who.tenant, env);
      const { next, unsure: _, ...done } = await this.#signIn(who.tenant, env, runner, how);
      return start({ ...done, ...(next && { next: commandIn(env, next) }) });
    },
    'sign-up': async (who, { env, tag: tags, ...input }) => {
      const { tenant } = who;
      const { secret: name } = input;
      const known = () => this.#mine(tenant, env, name);
      const keep: Parameters<typeof signUp>[1]['keep'] = async ({ password, ...login }) => {
        const value = password && strongPassword(password.length ?? PASSWORD_LETTERS);
        const place = await this.#exists(tenant, env);
        await this.#parts.vault.put(tenant, place, { name, kind: 'login', ...login, value, tags });
      };
      const needs = { waysTo: this.#waysTo(tenant), known, keep };
      return signUp(await this.#runner(tenant, env), needs, input);
    },
    fill: async (who, { env, tab, ref, secret, user, code, enter }) => {
      await this.#mayBeElsewhere(who, env, secret);
      const runner = await this.#runner(who.tenant, env);
      return changed(await runner.fill(tab, ref, secret, { user, code, enter }));
    },
    'secret.new': async (who, { env, name, site, username, length, tag: tags }) => {
      const sites = checkSites(site);
      const value = strongPassword(length);
      const secret = { name, kind: 'login' as const, sites, value, username, tags };
      await this.#parts.vault.put(who.tenant, await this.#exists(who.tenant, env), secret);
      return this.#sorted(who.tenant, env, secretInfo(secret));
    },
    'secret.save': async (who, { env, tab, ref, name, as, username, tag: tags }) => {
      const runner = await this.#runner(who.tenant, env);
      const saved = await runner.save(tab, ref, { name, as, username, tags });
      return this.#sorted(who.tenant, env, saved);
    },
    'secret.tag': async (who, { env, tag, secrets: names, remove }) => {
      const { vault } = this.#parts;
      for (const name of names) {
        if (!(await this.#mine(who.tenant, env, name))) throw noSecret(name);
      }
      const place = await this.#exists(who.tenant, env);
      await vault.tag(who.tenant, place, names, tag, !remove);
      const now = usableIn(place, await vault.list(who.tenant));
      return {
        secrets: now.filter(({ name }) => names.includes(name)),
        what: `${tag} ${names.join(' ')}`,
      };
    },
    show: async (who, { env, numbers }) => {
      const shown = await (await this.#runner(who.tenant, env)).show(numbers);
      return { shown, what: numbers.join(', ') };
    },
    'secret.share': async (who, { env, name }) => {
      needsAll(who, 'share secrets');
      const place = await this.#exists(who.tenant, env);
      const found = (await this.#parts.vault.list(who.tenant)).find((item) => item.name === name);
      if (found?.only_me && !isFor(place, found)) throw notShared(found, place);
      if (!found?.only_me) await this.#parts.vault.share(who.tenant, name, env);
      return this.#mine(who.tenant, env, name) as Promise<SecretInfo>;
    },
    request: async (who, { env, url, method, header, body, max }) => {
      checkNamed(url, ...header, body ?? '');
      const used = [...new Set(namesIn([url, ...header].join('\n')))];
      for (const name of used) await this.#mayBeElsewhere(who, env, name);
      const runner = await this.#runner(who.tenant, env);
      const answer = await runner.request({ url, method, headers: header, body });
      const left_out = Math.max(0, answer.body.length - max);
      const what = used.length > 0 ? `with ${used.join(', ')}` : undefined;
      return { ...answer, body: answer.body.slice(0, max), left_out, used, what };
    },

    exec: async (who, { env, program }) => {
      await this.#exists(who.tenant, env);
      const { tenant, agent, is_local, key } = who;
      const pass = await this.#parts.courier.admit({ tenant, agent, env, is_local, key });
      return { ...pass, what: program };
    },
    'secret.write': async (who, { env, file, keys }) => {
      // Whoever sits somewhere else has no file here, and would only get to see them.
      if (!who.is_local) {
        throw new MatchaError(
          'NOT_ALLOWED',
          "This key can use secrets, but never have them. So it can't put one in a file. A program can use them without that.",
          { next: 'help exec' },
        );
      }
      const { vault } = this.#parts;
      const place = await this.#exists(who.tenant, env);
      const all = await vault.list(who.tenant);
      for (const { secret: name } of keys) {
        const known = await this.#mine(who.tenant, env, name);
        if (!known) throw noSecret(name);
        const isOnlyMe = all.some((item) => item.name === name && item.only_me);
        checkForFile(known, isOnlyMe);
      }
      const [real, everything] = await Promise.all([
        vault.granted(who.tenant, place),
        vault.everything(who.tenant),
      ]);
      const passwords = everything
        .filter(({ kind }) => kind === 'login')
        .flatMap(toHideOf)
        .map(({ value }) => ({ name: 'of a login', value }));
      const given = keys.map(({ variable, secret }) => {
        const found = real.find(({ name }) => name === secret);
        if (!found?.value) throw noSecret(secret);
        // One that someone saved as a key as well. Only a whole one: a no to a part would help to guess it.
        if (heldBy(found.value, passwords).length > 0) {
          throw new MatchaError(
            'NOT_ALLOWED',
            `${secret} has the password of a login in it, and those never go in a file. A program can use it without a file.`,
            { next: 'help exec' },
          );
        }
        return { variable, secret, value: found.value };
      });
      const what = keys.map(({ variable, secret }) => `${variable}=${secret}`).join(' ');
      return { keys: given, what: `${what} in ${file}` };
    },

    ask: async (who, { env, kind, about, tab, live, name, site, username, as, tag: tags }) => {
      const wanted = { tenant: who.tenant, agent: who.agent, env, kind, about };
      const known = name ? await this.#mine(who.tenant, env, name) : undefined;
      if (kind === 'unlock' && !(await this.#exists(who.tenant, env)).only_me) {
        throw new MatchaError(
          'BAD_INPUT',
          `${env} needs no unlocking. Only-me secrets work in an environment made for them.`,
          { next: 'env new private --only-me' },
        );
      }
      if (kind === 'help') {
        if (!tab) throw new MatchaError('BAD_INPUT', 'Say which tab to show them: --tab t1');
        const tabs = await (await this.#runner(who.tenant, env)).tabs();
        if (!tabs.some((item) => item.tab === tab)) throw noTab(tab);
      }
      if (kind === 'secret' && !name) {
        throw new MatchaError('BAD_INPUT', 'Say what to call it: --name github');
      }
      if (kind === 'show' && !name) {
        throw new MatchaError('BAD_INPUT', 'Say which secret to show them: --name github');
      }
      if ((kind === 'show' || (kind === 'yes' && name)) && !known) {
        throw new MatchaError('NOT_FOUND', `There is no secret called ${name} here.`, {
          next: 'secrets',
        });
      }
      const isNew = kind === 'secret' && name;
      const kindOfSecret = as ? KINDS[as] : (known?.kind ?? KINDS.login);
      const secret = isNew
        ? { name, kind: kindOfSecret, sites: checkSites(site), username, tags }
        : known && { ...known, sites: kind === 'yes' ? checkSites(site) : known.sites };
      const linkTo = await this.#links(who);
      const ask = this.#asks.make({ ...wanted, tab, ...(secret && { secret }) });
      const link = linkTo(`/ask/${ask.token}`);
      const hasWindow =
        kind === 'help' && !live && who.may === 'act' && (await this.person.openWindow(ask));
      return { ask: ask.id, link, ...(hasWindow && { window: true }) };
    },
    answer: async (who, { ask: id, seconds }) => {
      const ask = this.#asks.get(who.tenant, id);
      if (!mayUse(who, ask.env)) throw new MatchaError('NOT_ALLOWED', "That isn't your ask.");
      await this.#asks.settled(ask, seconds * 1000);
      const given =
        ask.state === 'done' && ask.kind === 'secret' && ask.secret
          ? await this.#mine(who.tenant, ask.env, ask.secret.name)
          : undefined;
      return {
        ...infoOf(ask),
        ...(ask.note && { note: ask.note }),
        ...(given && { secret: given }),
        ...(ask.kind === 'help' && ask.tab && { tab: ask.tab }),
      };
    },

    'env.new': (who, input) => {
      needsAll(who, 'make environments');
      return this.#newEnvironment(who.tenant, input);
    },
    'env.show': (who, { env }) => this.#showEnvironment(who.tenant, env),
    'env.close': async (who, { env }) => {
      const { temporary = false, only_me = false } = await this.#exists(who.tenant, env);
      if (temporary && who.may !== 'act') {
        throw new MatchaError(
          'NOT_ALLOWED',
          `This key can only read, and closing ${env} would throw it away.`,
        );
      }
      const live = this.#live.get(keyOf(who.tenant, env));
      if (live) await this.#stop(await live);
      else if (temporary) await this.#throwAway(who.tenant, env);
      this.#unlocked.delete(keyOf(who.tenant, env));
      return { temporary, locked: only_me };
    },
    'env.delete': async (who, { env }) => {
      needsAll(who, 'throw environments away');
      if (env === MAIN) {
        throw new MatchaError(
          'NOT_ALLOWED',
          `${MAIN} holds the everyday logins, so it stays. For a clean start, make another.`,
          { next: 'env new fresh --temporary' },
        );
      }
      await this.#exists(who.tenant, env);
      if (this.#asks.needs(who.tenant, env)) {
        throw new MatchaError('PERSON_BUSY', `A person is still needed in ${env}.`, {
          next: 'status',
        });
      }
      const live = await this.#live.get(keyOf(who.tenant, env));
      if (live) await this.#stop(live);
      // A temporary one is gone by now.
      await this.#exists(who.tenant, env).then(
        () => this.#throwAway(who.tenant, env),
        () => {},
      );
      return {};
    },
  };

  /** The first link also lets its person pick their password. Nobody else can do that. */
  async #links(who: Principal): Promise<(path: string) => string> {
    const first = await this.person.first(who.tenant);
    if (first && !who.is_local) throw noPassword();
    // What comes after the "#" is not sent, so it is in no log on the way.
    return (path) => this.#parts.linkFor(path) + (first ? `#first=${first}` : '');
  }

  /** Only what a job needs: some logins, or a copy of another environment, or a part of one. */
  async #newEnvironment(
    tenant: string,
    { env, from, site, secret, temporary, only_me, locale, timezone }: InputOf<'env.new'>,
  ): Promise<OutputOf<'env.new'>> {
    const { environments, runners, vault } = this.#parts;
    if (site.length > 0 && !from) {
      throw new MatchaError('BAD_INPUT', 'Say where to copy those sites from, like --from main');
    }
    const sites = site.length > 0 ? checkSites(site) : undefined;
    const source = from ? await this.#exists(tenant, from) : undefined;
    if (only_me && env === MAIN) {
      throw new MatchaError('BAD_INPUT', `${MAIN} is for every day, so it is always open.`, {
        next: 'env new private --only-me',
      });
    }
    if (source?.only_me && !only_me) {
      throw new MatchaError('BAD_INPUT', `${from} is only-me, so a copy of it must be too.`, {
        next: `env new ${env} --from ${from} --only-me`,
      });
    }
    await this.#mustBeOpen(source);
    const all = await vault.list(tenant);
    for (const name of secret) {
      const found = all.find((item) => item.name === name);
      if (found?.only_me) throw notShared(found, { id: env, only_me });
      if (!found) throw noSecret(name);
    }
    const isWanted = (item: SecretInfo) =>
      !sites || item.sites.some((one) => sites.some((other) => sameSite(one, other)));
    // Only the person hands out only-me secrets, and they do so when they unlock.
    const theirs = source && all.filter((item) => !item.only_me && isFor(source, item));
    const names = (theirs ?? []).filter(isWanted).map(({ name }) => name);

    const made = {
      tenant,
      id: env,
      settings: {
        ...source?.settings,
        ...(locale && { locale }),
        ...(timezone && { timezone }),
      },
      ...(temporary && { temporary }),
      ...(only_me && { only_me }),
    };
    await environments.create(made);
    try {
      const notices = source
        ? (await runners.copy(await this.#runner(tenant, source.id), made, sites)).notices
        : [];
      for (const name of new Set([...names, ...secret])) await vault.share(tenant, name, env);
      // Its person has not said yet what it may use, so it can't be opened to look inside.
      if (only_me) {
        const secrets = usableIn(made, await vault.list(tenant));
        return { ...infoAbout(made), sites: [], secrets, notices };
      }
      const shown = await this.#showEnvironment(tenant, env);
      return { ...shown, notices: [...notices, ...shown.notices] };
    } catch (error) {
      const live = await this.#live.get(keyOf(tenant, env))?.catch(() => undefined);
      if (live) await this.#stop(live);
      await this.#throwAway(tenant, env).catch(() => {});
      throw error;
    }
  }

  async #showEnvironment(tenant: string, env: string): Promise<OutputOf<'env.show'>> {
    const runner = await this.#runner(tenant, env);
    const environment = await this.#exists(tenant, env);
    return {
      ...infoAbout(environment),
      sites: await runner.sites(),
      secrets: usableIn(environment, await this.#parts.vault.list(tenant)),
      notices: [],
    };
  }

  /** The environment itself, which is all of its logins. Its secrets live on in the vault. */
  async #throwAway(tenant: string, env: string): Promise<void> {
    // Another one with the same name is another job.
    this.#unlocked.delete(keyOf(tenant, env));
    await this.#parts.environments.delete(tenant, env);
    await this.#parts.vault.leave(tenant, env);
  }

  /** The main one counts too, before anyone has used it. */
  async #environments(tenant: string): Promise<Environment[]> {
    const all = await this.#parts.environments.list(tenant);
    if (all.some(({ id }) => id === MAIN)) return all;
    return [{ tenant, id: MAIN, settings: {} }, ...all];
  }

  async #find(tenant: string, env: string): Promise<Environment | undefined> {
    return (await this.#environments(tenant)).find(({ id }) => id === env);
  }

  async #exists(tenant: string, env: string): Promise<Environment> {
    const found = await this.#find(tenant, env);
    if (found) return found;
    throw new MatchaError('NOT_FOUND', `There is no environment called ${env}.`, {
      next: 'status',
    });
  }

  /** What is known about a secret here. Throws when the name belongs to one we can't use. */
  async #mine(tenant: string, env: string, name: string): Promise<SecretInfo | undefined> {
    const found = (await this.#parts.vault.list(tenant)).find((item) => item.name === name);
    if (!found) return undefined;
    const place = await this.#place(tenant, env);
    if (isFor(place, found)) return usableIn(place, [found])[0];
    throw notShared(found, place);
  }

  /** What was just saved. Without a tag, it says which ones there are, and picks none by itself. */
  async #sorted<T extends SecretInfo>(tenant: string, env: string, saved: T) {
    if (saved.tags) return saved;
    const all = usableIn(await this.#place(tenant, env), await this.#parts.vault.list(tenant));
    const other_tags = tagsOf(all);
    return { ...saved, ...(other_tags.length > 0 && { other_tags }) };
  }

  /** Also for one that is not there yet. */
  async #place(tenant: string, env: string): Promise<Place> {
    return (await this.#find(tenant, env)) ?? { id: env };
  }

  /** An only-me environment waits for its person. */
  async #mustBeOpen(environment: Environment | undefined): Promise<void> {
    if (!environment?.only_me) return;
    const { tenant, id } = environment;
    await this.#notLocked(environment);
    this.#lockWhenIdle(tenant);
    // Closing its browser would lock it too, so any command keeps that open.
    if (this.#live.has(keyOf(tenant, id))) this.#restWhenIdle(tenant, id);
  }

  async #notLocked({ tenant, id, only_me }: Environment): Promise<void> {
    const isOpen = async () => (await this.#parts.vault.onlyMe(tenant)) === 'open';
    if (!only_me || (this.#unlocked.has(keyOf(tenant, id)) && (await isOpen()))) return;
    throw new MatchaError('LOCKED', `${id} is only-me, and its person has to unlock it first.`, {
      next: `ask unlock "<what you need it for>" --env ${id}`,
    });
  }

  /** `open` opens the vault. Whoever was let in before it was locked, has to ask again. */
  async #unlock(tenant: string, env: string, open: () => Promise<void>): Promise<void> {
    if ((await this.#parts.vault.onlyMe(tenant)) !== 'open') await this.#lockAll(tenant);
    await open();
    this.#unlocked.add(keyOf(tenant, env));
    this.#lockWhenIdle(tenant);
  }

  async #lockAll(tenant: string): Promise<void> {
    for (const { id } of await this.#environments(tenant)) this.#unlocked.delete(keyOf(tenant, id));
    await this.#parts.vault.lock(tenant);
  }

  #lockWhenIdle(tenant: string): void {
    clearTimeout(this.#locking.get(tenant));
    const timer = setTimeout(async () => {
      const all = await this.#environments(tenant);
      const isNeeded = all.some(({ id, only_me }) => only_me && this.#asks.needs(tenant, id));
      if (isNeeded) this.#lockWhenIdle(tenant);
      else await this.#lock(tenant);
    }, this.#parts.idleMs ?? IDLE_MS);
    if (typeof timer === 'object') timer.unref();
    this.#locking.set(tenant, timer);
  }

  /**
   * Closes the only-me browsers, and then the vault. In that order: as long as a page can be read,
   * its secrets must be known to be hidden.
   */
  async #lock(tenant: string): Promise<void> {
    clearTimeout(this.#locking.get(tenant));
    const live = await this.#onlyMeLive(tenant);
    await Promise.allSettled(live.map((one) => this.#stop(one)));
    await this.#lockAll(tenant);
  }

  async #onlyMeLive(tenant: string): Promise<Live[]> {
    const live = await Promise.allSettled(this.#live.values());
    return live
      .flatMap((one) => (one.status === 'fulfilled' ? one.value : []))
      .filter(({ environment }) => environment.only_me && environment.tenant === tenant);
  }

  /** "Not shared yet" helps more than "there is none", but only whoever may share hears it. */
  async #mayBeElsewhere(who: Principal, env: string, name: string): Promise<void> {
    if (who.environments === 'all') await this.#mine(who.tenant, env, name);
  }

  /** Whoever comes to a site hears which shortcuts it has, and how to make an account when they have none. */
  async #pointing<T extends { tab: string; url: string; notices: string[] }>(
    who: Principal,
    env: string,
    page: T,
  ): Promise<T> {
    if (who.may !== 'act') return page;
    const { tenant } = who;
    const notices = [...page.notices];
    const all = await this.#manifests.shortcuts(tenant, page.url);
    const [first] = all;
    if (first) {
      const names = all.slice(0, MOST_SHORTCUTS).map(({ name }) => name);
      const more = all.length > names.length ? ` and ${all.length - names.length} more` : '';
      const command = commandIn(env, `run ${page.tab} ${usageOf(first)}`);
      notices.push(`Shortcuts here: ${names.join(', ')}${more}. Like: matcha ${command}`);
    }
    const [way, ...others] = (await this.#manifests.ways(tenant, page.url, 'signUp'))?.ways ?? [];
    if (way && (await this.#loginsFor(tenant, env, page.url)).length === 0) {
      const command = commandIn(env, `sign-up <new name> ${usageOfWay(page.tab, way)}`);
      const more = others.map(({ name }) => `, or --way ${name}`).join('');
      notices.push(`To make an account here: matcha ${command}${more}`);
    }
    return { ...page, notices };
  }

  async #act(
    who: Principal,
    { env, tab, passkey }: { env: string; tab: string; passkey?: string | undefined },
    action: Action,
  ): Promise<OutputOf<'click'>> {
    const runner = await this.#runner(who.tenant, env);
    const change = await act(runner, tab, action, { passkey });
    const learned = action.do === 'scroll' ? [] : await this.#blanks.watch(who, env, change);
    return changed({ ...change, notices: [...change.notices, ...learned] });
  }

  #signIn(tenant: string, env: string, runner: Runner, how: SigningIn) {
    const known = () => this.#mine(tenant, env, how.secret);
    return signIn(runner, { waysTo: this.#waysTo(tenant), known }, how);
  }

  #waysTo(tenant: string) {
    return (what: 'signIn' | 'signUp', address: string) =>
      this.#manifests.ways(tenant, address, what);
  }

  /** The ones for this page that this environment may use. */
  async #loginsFor(tenant: string, env: string, address: string): Promise<SecretInfo[]> {
    const all = usableIn(await this.#place(tenant, env), await this.#parts.vault.list(tenant));
    return all.filter(
      ({ kind, sites }) => kind === 'login' && sites.some((site) => siteCovers(site, address)),
    );
  }

  /** The only one for this site, or the one that was used there. Nobody else may choose between them. */
  async #loginFor(
    tenant: string,
    env: string,
    site: string,
    runner: Runner,
  ): Promise<SecretInfo | undefined> {
    const fit = await this.#loginsFor(tenant, env, originOf(site));
    if (fit.length < 2) return fit[0];
    const used = (await runner.sites()).find((one) => siteCovers(one.site, originOf(site)));
    return fit.find(({ name }) => name === used?.signed_in_with);
  }

  /**
   * Logins run out. With the login in the vault that needs nobody, but a wrong password tried
   * over and over gets an account locked, so after one refusal this waits for the agent.
   */
  async #signInAgain(
    tenant: string,
    env: string,
    site: string,
    runner: Runner,
  ): Promise<string | undefined> {
    const login = await this.#loginFor(tenant, env, site, runner);
    if (!login) return undefined;
    const key = JSON.stringify([tenant, login.name]);
    if (Date.now() - (this.#refused.get(key) ?? 0) < REFUSED_MS) return undefined;
    // Fails when nobody has signed in with it yet. Then the agent has to do that first.
    const how = { secret: login.name, isAlone: true };
    const done = await this.#signIn(tenant, env, runner, how).catch(() => undefined);
    if (!done) return undefined;
    await runner.close(done.tab).catch(() => {});
    if (done.signed_in) return login.name;
    this.#refused.set(key, Date.now());
    // Then the page that was asked for tells. Once.
    return done.unsure ? login.name : undefined;
  }

  /**
   * The environment's browser, started if needed. So an agent never has to open anything
   * first, and two agents in one environment share one browser.
   */
  async #runner(tenant: string, env: string): Promise<Runner> {
    const runner = await (await this.#open(tenant, env)).runner();
    if (runner) return runner;
    const { id } = this.#asks.neededFor(tenant, env) ?? {};
    throw new MatchaError(
      'PERSON_BUSY',
      'A person has this browser in a window of their own right now.',
      { next: id ? `answer ${id}` : 'status' },
    );
  }

  async #open(tenant: string, env: string): Promise<Live> {
    const key = keyOf(tenant, env);
    let live = this.#live.get(key);
    if (!live) {
      live = this.#start(tenant, env, () => this.#live.delete(key));
      this.#live.set(key, live);
      live.catch(() => this.#live.delete(key));
    }
    const open = await live;
    this.#restWhenIdle(tenant, env);
    return open;
  }

  /** Saves, stops the browser, and frees the lock. */
  async #stop(live: Live): Promise<void> {
    await live.stop();
    const { tenant, id, temporary } = live.environment;
    if (temporary) await this.#throwAway(tenant, id);
  }

  #isBusy(key: string): () => void {
    this.#busy.set(key, (this.#busy.get(key) ?? 0) + 1);
    return () => {
      const left = (this.#busy.get(key) ?? 1) - 1;
      if (left > 0) this.#busy.set(key, left);
      else this.#busy.delete(key);
    };
  }

  /** Agents forget to clean up. Nothing is lost: the next command brings the tabs back. */
  #restWhenIdle(tenant: string, env: string): void {
    const key = keyOf(tenant, env);
    clearTimeout(this.#idle.get(key));
    const timer = setTimeout(async () => {
      this.#idle.delete(key);
      const isNeeded = this.#busy.has(key) || this.#asks.needs(tenant, env);
      if (isNeeded) return this.#restWhenIdle(tenant, env);
      const live = await this.#live.get(key);
      if (live) await this.#stop(live).catch(() => {});
    }, this.#parts.idleMs ?? IDLE_MS);
    // Timers are plain numbers outside Node.
    if (typeof timer === 'object') timer.unref();
    this.#idle.set(key, timer);
  }

  /** The first name wins when two have the same value, so the ones this environment knows go first. */
  async #toHide(environment: Environment): Promise<ToHide[]> {
    const { vault } = this.#parts;
    const { tenant } = environment;
    const all = await Promise.all([vault.granted(tenant, environment), vault.everything(tenant)]);
    // Locked just now, while this browser is still stopping? Then that list is not complete.
    await this.#notLocked(environment);
    return all.flat().flatMap(toHideOf);
  }

  async #lease(tenant: string, env: string) {
    const { environments } = this.#parts;
    try {
      return await environments.lease(tenant, env);
    } catch (error) {
      if (!(error instanceof MatchaError) || error.code !== 'NOT_FOUND') throw error;
      if (env !== MAIN)
        throw new MatchaError(error.code, error.message, { next: `env new ${env}` });
      await environments.create({ tenant, id: env, settings: {} });
      return environments.lease(tenant, env);
    }
  }

  async #start(tenant: string, env: string, forget: () => void): Promise<Live> {
    const lease = await this.#lease(tenant, env);
    const { environment } = lease;
    try {
      // It may have been locked a moment ago.
      await this.#mustBeOpen(environment);
      return await Live.start({
        environment,
        host: this.#parts.runners,
        given: {
          secrets: () => this.#parts.vault.granted(tenant, environment),
          toHide: () => this.#toHide(environment),
          keep: (secret) => this.#parts.vault.put(tenant, environment, secret),
          manifests: () => this.#manifests.rulings(tenant),
        },
        over: async () => {
          // What was unlocked was this browser, also when it crashed. The next one is another job.
          this.#unlocked.delete(keyOf(tenant, env));
          clearTimeout(this.#idle.get(keyOf(tenant, env)));
          await lease.release();
          forget();
          // Whoever closes the last one is done with these secrets too.
          const isLast = environment.only_me && (await this.#onlyMeLive(tenant)).length === 0;
          if (isLast) await this.#lockAll(tenant);
        },
      });
    } catch (error) {
      await lease.release();
      throw error;
    }
  }
}

/** The same error, with a next command that stays in the environment it is about. */
function inEnvironment(error: MatchaError, request: unknown): MatchaError {
  const { env } = (request ?? {}) as { env?: unknown };
  if (!error.next) return error;
  const { code, message, cause } = error;
  const next = commandIn(typeof env === 'string' ? env : MAIN, error.next);
  return new MatchaError(code, message, { cause, next });
}

/** A page, or the part of it that was asked for. */
function start<T extends Look>(
  { lines, ...seen }: T,
  {
    find,
    actions = false,
    max = START_OF_PAGE,
  }: Partial<Omit<InputOf<'look'>, 'env' | 'tab'>> = {},
  fit = startOf,
) {
  // Cut only after hiding. Cutting first could leave half a secret that nothing matches.
  const { text, left_out } = fit(narrow(lines, { find, actions }), max);
  return { ...seen, page: text, left_out };
}

function changed(change: Change): OutputOf<'click'> {
  const { lines, added: _, gone, now, refused, ...more } = change;
  const rest = { ...more, notices: [...more.notices, ...(refused ? [refused] : [])] };
  return lines
    ? { ...start({ ...rest, lines }), ...NO_CHANGE }
    : { ...rest, ...brief({ gone, now }) };
}

const onlyReads = () => new MatchaError('NOT_ALLOWED', 'This key can only read.');

const keyOf = (tenant: string, env: string) => JSON.stringify([tenant, env]);
const envOf = (request: unknown): string => {
  const env = typeof request === 'object' && request && 'env' in request ? request.env : undefined;
  return typeof env === 'string' ? env : MAIN;
};

const mayUse = (who: Principal, env: string) =>
  who.environments === 'all' || who.environments.includes(env);

/** Some of what "do" takes only makes sense for a table, and it needs something to do. */
function checkAlone({ steps, rows, new: isNew, want }: Omit<InputOf<'do'>, 'env'>): void {
  const flag = rows !== undefined ? '--rows' : isNew ? '--new' : want.length > 0 && '--want';
  const problem = flag
    ? `${flag} is for a table. Give it with --each rows.csv`
    : steps.length === 0 && 'Say what to do there, like "Name=Ada" Save see:Saved';
  if (problem) {
    throw new MatchaError('BAD_INPUT', problem, { next: flag ? 'docs many' : 'help do' });
  }
}

function needsAll(who: Principal, what: string): void {
  if (who.environments === 'all') return;
  throw new MatchaError('NOT_ALLOWED', `This key can't ${what}.`);
}

/** Like `Vault.granted`: an only-me secret is never for an ordinary environment. */
const isFor = ({ id, only_me }: Place, item: Kept) =>
  item.environments.includes(id) && (!item.only_me || only_me === true);

/** The secrets of one environment, without saying who else has them. */
const usableIn = (place: Place, all: Kept[]) =>
  all
    .filter((item) => isFor(place, item))
    .map(({ environments: _, only_me: __, ...info }): SecretInfo => info);

const tagsOf = (all: SecretInfo[]) => [...new Set(all.flatMap(({ tags = [] }) => tags))].sort();

const noSecret = (name: string) =>
  new MatchaError('NOT_FOUND', `There is no secret called ${name}.`, { next: 'secrets' });

/** A file stays open for everything on this computer. So passwords and what is only-me never go in one. */
function checkForFile(secret: SecretInfo, isOnlyMe: boolean): void {
  const { name, kind, sites } = secret;
  if (kind === 'login') {
    throw new MatchaError('NOT_ALLOWED', `${name} is a login. Only keys can go in a file.`, {
      next: `ask secret "An API key for ${sites[0]}" --name ${name}-key --site ${sites[0]} --as key`,
    });
  }
  if (isOnlyMe) {
    throw new MatchaError(
      'NOT_ALLOWED',
      `${name} is only-me, and a file stays open when that is locked again. A program can use it without a file.`,
      { next: 'help exec' },
    );
  }
}

/** Why an environment can't use a secret, and how to change that. */
function notShared({ name, only_me }: Kept, env: Place) {
  const why = `There is a secret called ${name}, but it is not shared with ${env.id}.`;
  if (!only_me)
    return new MatchaError('NOT_ALLOWED', why, { next: `secret share ${name} --env ${env.id}` });
  return env.only_me
    ? new MatchaError('NOT_ALLOWED', `${why} It is only-me, so its person has to allow that.`, {
        next: `ask unlock "<what you need ${name} for>" --env ${env.id}`,
      })
    : new MatchaError('NOT_ALLOWED', `${why} It is only-me, and ${env.id} is not.`, {
        next: 'env new private --only-me',
      });
}

/** What also works in an only-me environment while it is locked. */
function worksLocked(name: OperationName, input: unknown): boolean {
  if (name === 'ask') {
    const { kind, name: secret } = input as InputOf<'ask'>;
    return kind === 'unlock' || (kind === 'yes' && !secret);
  }
  return ['log', 'env.new', 'env.close', 'env.delete'].includes(name);
}

/** The text that someone looks for is in it. */
const isFound = ({ found, sent }: Pick<RequestInfo, 'found' | 'sent'>) =>
  found !== undefined || sent !== undefined;

const infoAbout = ({ id, temporary = false, only_me = false, settings }: Environment) => ({
  ...{ env: id, temporary, only_me },
  ...(settings.locale && { locale: settings.locale }),
  ...(settings.timezone && { timezone: settings.timezone }),
});

const KINDS = { login: 'login', key: 'api_key' } as const;

/** Has every kind of letter that sites like to insist on. */
function strongPassword(length: number): string {
  const kinds = ['abcdefghijkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_!'];
  for (;;) {
    const made = randomId(length, kinds.join(''));
    if (kinds.every((kind) => [...kind].some((letter) => made.includes(letter)))) return made;
  }
}

/** Picks the few safe details for the log. Typed text and inputs stay out of it. */
function describe(name: string, request: unknown, what: string | undefined) {
  const input = (typeof request === 'object' && request !== null ? request : {}) as Record<
    string,
    unknown
  >;
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : undefined);
  const known = isOperation(name) ? operations[name].input.shape : {};
  const env = text(input.env) ?? ('env' in known && name !== 'log' ? MAIN : undefined);
  // What comes after the "?" can hold a search, and a long random part can be a way in.
  const tab = text(input.tab) ?? '';
  const isTab = !/[.:/]/.test(tab);
  const urls = Array.isArray(input.urls) ? input.urls : [];
  const address = text(input.url) ?? text(urls[0]) ?? (isTab ? '' : tab);
  const url = parseAddress(finishAddress(address, 'http://same-site.invalid'));
  const parts = url?.pathname.replace(/\/$/, '').split('/');
  const path = parts?.map((part) => hideRandom(part)).join('/');
  const place = url?.host === 'same-site.invalid' ? path || '/' : url && url.host + path;
  const more = urls.length > 1 ? ` and ${urls.length - 1} more` : '';
  const about =
    name === 'at' || name === 'read' ? [`${place}${more}:`, text(what)] : [text(what), place];
  const refs = Array.isArray(input.refs) ? input.refs.map(text) : [];
  const target = [isTab && tab, text(input.ref), ...refs, ...about, text(input.site)]
    .concat(text(input.name), text(input.secret), text(input.passkey), text(input.ask))
    .filter(Boolean)
    .join(' ');
  const why = text(input.why);
  return { ...(env && { env }), ...(target && { target }), ...(why && { why }) };
}
