import { blanksOf, type Doing, filled, type Own, type Shortcut } from '@matcha/manifest';
import {
  finishAddress,
  type InputOf,
  inQuotes,
  MatchaError,
  type OutputOf,
  originOf,
  type SecretInfo,
  siteCovers,
} from '@matcha/protocol';
import { isTab } from './names.ts';
import type { Runner, SignedIn } from './ports.ts';
import { addressOf, checkBlanks, checkValues, readBlanks, wholeAddress } from './shortcuts.ts';
import { checkPlace, type Login, take } from './steps.ts';

/** Whoever waits for a page to sign someone in has some time. */
const SIGN_IN_SECONDS = 10;

/** What the manifest of a site says about signing in or up there. */
export interface Ways {
  site: string;
  ways: Shortcut[];
}

const ownsOf = (steps: Doing[], isAlways = false): Own[] =>
  steps.flatMap((step): Own[] => {
    if (step.do === 'own') return [step.what];
    return step.do === 'maybe' && !isAlways ? ownsOf(step.steps) : [];
  });
const passkeyIn = (steps: Doing[]) =>
  steps
    .flatMap((step) => (step.do === 'maybe' ? step.steps : [step]))
    .find((step) => step.do === 'click' && step.passkey);

/** The step that makes the password for a new account. */
const passwordIn = ({ steps }: Shortcut) => {
  const step = steps.find((one) => one.do === 'own' && one.what === 'new password');
  return step?.do === 'own' ? step : undefined;
};

/** What someone has to say before an account can be made: who it is for, and what is in the blanks. */
function wantedBy(way: Pick<Shortcut, 'steps'>): string[] {
  const owns = ownsOf(way.steps).filter((what) => what === 'email' || what === 'username');
  return [...new Set([...owns, ...blanksOf(way)])];
}

/** The rest of a command that makes an account: "crates.io email=… name=… --way google". */
export function usageOfWay(where: string, way: Shortcut): string {
  const wanted = wantedBy(way).map((name) => `${name}=…`);
  return [where, ...wanted, ...(way.name ? [`--way ${way.name}`] : [])].join(' ');
}

/** The same for signing in: "sign-in club team=… --way google". */
export function usageOfSignIn(login: string, way: Shortcut): string {
  const wanted = blanksOf(way).map((name) => `${name}=…`);
  return [`sign-in ${login}`, ...wanted, ...(way.name ? [`--way ${way.name}`] : [])].join(' ');
}

/** The one with this name, or the only one. Two ways make two accounts, so nobody else may choose. */
function wayToSignUp({ site, ways }: Ways, name: string | undefined, login: string) {
  const found = name === undefined ? ways.length === 1 && ways[0] : named(ways, name);
  if (found) return found;
  const all = ways.map((way) => {
    const about = way.about ? `\n    ${way.about.replaceAll('\n', '\n    ')}` : '';
    return `\n  matcha sign-up ${login} ${usageOfWay(site, way)}${about}`;
  });
  const problem =
    name === undefined
      ? `There are ${ways.length} ways to make an account on ${site}. Pick one:`
      : `There is no way called "${name}" on ${site}:`;
  throw new MatchaError('BAD_INPUT', problem + all.join(''));
}

const named = (ways: Shortcut[], name: string) => ways.find((way) => way.name === name);

/**
 * The first way that this login has everything for. All of them lead to the same account, and whoever
 * wrote them put the best one first. `isAlone` is for when nobody is there to read an email, or to say
 * what goes in a blank.
 */
export function wayToSignIn(
  { site, ways }: Ways,
  { name: login, has, username }: SecretInfo,
  { way: name, isAlone = false }: Pick<SigningIn, 'way' | 'isAlone'>,
): Shortcut {
  const lacks = ({ steps }: Shortcut): string[] => {
    const owns = ownsOf(steps, true);
    return [
      ...(owns.includes('password') && !has.includes('password') ? ['password'] : []),
      ...(owns.includes('code') && !has.includes('code') ? ['one-time codes'] : []),
      ...(passkeyIn(steps) && !has.includes('passkey') ? ['passkey'] : []),
      ...(owns.includes('username') && !username ? ['user name'] : []),
      ...(owns.includes('email') && !username?.includes('@') ? ['email address'] : []),
    ];
  };
  if (name !== undefined) {
    const found = named(ways, name);
    if (found) return found;
    const all = ways.map((way) => way.name || 'the only one').join(', ');
    throw new MatchaError('BAD_INPUT', `There is no way called "${name}" on ${site}: ${all}.`);
  }
  const fit = ways.filter((way) => lacks(way).length === 0);
  const needsNobody = (way: Shortcut) =>
    blanksOf(way).length === 0 && !ownsOf(way.steps, true).includes('code from email');
  const best = fit.find((way) => !isAlone || needsNobody(way));
  if (best) return best;
  const missing = ways.map((way) => (way.name ? `${way.name}: ` : '') + lacks(way).join(', '));
  throw new MatchaError(
    'BAD_INPUT',
    `${login} does not have what ${site} asks for. It lacks ${missing.join('. ')}.`,
    { next: 'secrets' },
  );
}

/** Where to go on when the email is there: from the field for it. */
function fromCode(way: Shortcut, site: string): Doing[] {
  const isIt = (step: Doing) => step.do === 'own' && step.what === 'code from email';
  for (const [at, step] of way.steps.entries()) {
    if (isIt(step)) return way.steps.slice(at);
    if (step.do !== 'maybe') continue;
    const inside = step.steps.findIndex(isIt);
    if (inside >= 0) return [...step.steps.slice(inside), ...way.steps.slice(at + 1)];
  }
  throw new MatchaError('BAD_INPUT', `${site} sends no code in an email, says its manifest.`);
}

interface Walking {
  site: string;
  way: Shortcut;
  /** A tab, or an address. */
  tab: string;
  /** The address that this is, or that this shows. */
  url: string;
  login: Login;
  /** What goes in the blanks. */
  values?: Record<string, string>;
  seconds?: number | undefined;
  max?: number | undefined;
}

/** Takes the steps, and says too if the last one was proof that it worked. */
export async function walk(
  runner: Runner,
  { site, way, tab, url, login, values = {}, ...how }: Walking,
) {
  const steps = (login.sent ? fromCode(way, site) : way.steps).map((step) => {
    const next = filled(step, values);
    return 'address' in next ? { ...next, address: wholeAddress(next.address, site, url) } : next;
  });
  const done = await take(runner, { tab, steps, site, login, ...how });
  const last = steps.at(-1);
  const isProven = last?.do === 'see' && done.did.at(-1) === `see:${last.text}`;
  const [first] = steps;
  return { done, isProven, from: first && 'address' in first ? first.address : url };
}

interface Knows {
  waysTo: (what: 'signIn' | 'signUp', address: string) => Promise<Ways | undefined>;
  /** What is known about this login, when there is one already. */
  known: () => Promise<SecretInfo | undefined>;
}

export interface SigningIn {
  secret: string;
  tab?: string | undefined;
  way?: string | undefined;
  code?: string | undefined;
  blanks?: string[] | undefined;
  /** No agent waits for this, so it does nothing that would need one. */
  isAlone?: boolean | undefined;
}

/**
 * "matcha sign-in": the way that the manifest of the site says. Without one, the runner finds its own way
 * as long as the page is plain about it.
 */
export async function signIn(
  runner: Runner,
  { waysTo, known }: Knows,
  { secret: name, tab, way: asked, code, blanks = [], isAlone }: SigningIn,
): Promise<SignedIn> {
  const login = await known().catch(() => undefined);
  const home = login?.sites[0];
  const url = tab ? await addressOf(runner, tab) : home ? originOf(home) : '';
  const isHere = login?.kind === 'login' && url && login.sites.some((one) => siteCovers(one, url));
  const ways = isHere ? await waysTo('signIn', url) : undefined;
  if (!login || !ways) {
    const isPlain = asked === undefined && code === undefined && blanks.length === 0;
    if (isPlain) return runner.signIn(name, tab);
    throw new MatchaError(
      'BAD_INPUT',
      'Blanks, --way and --code are for a site with sign-in steps in its manifest, and this one has none.',
      { next: 'docs sign-in' },
    );
  }
  if (code && !tab) throw waitsWhere();
  const way = wayToSignIn(ways, login, { way: asked, isAlone });
  const { site } = ways;
  const steps = code ? fromCode(way, site) : way.steps;
  const given = readBlanks(blanks);
  const about = way.about ? `\n${way.about}` : '';
  const usage = `matcha ${usageOfSignIn(name, { ...way, steps })}${about}`;
  checkBlanks(name, { wanted: blanksOf({ steps }), had: blanksOf(way), given, usage });
  checkValues({ name: 'signIn', steps }, given);
  const { username } = login;
  const more = [
    ...again(blanksOf({ steps: rest(way, site) }), given),
    ...(way.name ? [`--way ${way.name}`] : []),
    '--code <code>',
  ].join(' ');
  const { done, isProven, from } = await walk(runner, {
    ...{ site, way, tab: tab ?? url, url, values: given, seconds: SIGN_IN_SECONDS },
    login: {
      ...{ name, username, sent: code },
      email: username && isEmail(username) ? username : undefined,
      next: (at) => `sign-in ${name} ${at} ${more}`,
    },
  });
  const did = done.did.filter((one) => !one.startsWith('see:'));
  const [problem] = done.problems;
  if (!problem) return runner.signedIn(done.tab, name, { from, isProven, did });
  const look = await runner.look(done.tab);
  const { next } = done;
  return { ...look, signed_in: false, did, problem: problem.problem, ...(next && { next }) };
}

const waitsWhere = () =>
  new MatchaError('BAD_INPUT', 'Say in which tab the site waits for the code, like t4.', {
    next: 'status',
  });

interface Needs extends Knows {
  keep: (login: {
    sites: string[];
    username: string | undefined;
    /** How long its new password has to be. None, when it is for a passkey, or another site vouches. */
    password: { length: number | undefined } | undefined;
  }) => Promise<void>;
}

/** "matcha sign-up": makes an account, only in the way that someone wrote down for this site. */
export async function signUp(
  runner: Runner,
  needs: Needs,
  {
    secret: name,
    tab,
    blanks,
    way: asked,
    code,
    ...how
  }: Omit<InputOf<'sign-up'>, 'env' | 'why' | 'tag'>,
): Promise<OutputOf<'sign-up'>> {
  checkPlace(tab);
  const url = isTab(tab) ? await addressOf(runner, tab) : finishAddress(tab);
  const known = await needs.waysTo('signUp', url);
  if (!known) throw nobodyWrote(URL.parse(url)?.host ?? tab);
  const way = wayToSignUp(known, asked, name);
  const { site } = known;
  if (code && !isTab(tab)) throw waitsWhere();

  const about = way.about ? `\n${way.about}` : '';
  const steps = code ? fromCode(way, site) : way.steps;
  const old = await needs.known();
  const given = readBlanks(blanks);
  if (code) Object.assign(given, { ...whoIs(old?.username, wantedBy({ steps })), ...given });
  checkBlanks(name, {
    ...{ wanted: wantedBy({ steps }), had: wantedBy(way), given },
    usage: `matcha sign-up ${name} ${usageOfWay(isTab(tab) ? tab : site, way)}${about}`,
  });
  checkValues({ name: 'signUp', steps }, given);
  const username = code ? old?.username : await usernameOf(needs, url, given);
  if (old) checkSame(old, { url, username, name });
  const password = passwordIn(way);
  // First the vault, and then the site. The other way around, a way in could get lost.
  if (!old && (password || passkeyIn(way.steps))) {
    const made = password && { length: password.length };
    await needs.keep({ sites: [site], username, password: made });
  }

  const left = code ? [] : wantedBy({ steps: rest(way, site) }).filter((one) => !isWho(one));
  const more = [
    ...again(left, given),
    ...(way.name ? [`--way ${way.name}`] : []),
    '--code <code>',
  ].join(' ');
  const { done } = await walk(runner, {
    ...{ site, way, tab, url, values: given, ...how },
    login: {
      ...{ name, email: given.email, username: given.username, sent: code },
      next: (at) => `sign-up ${name} ${at} ${more}`,
    },
  });
  const isDone = done.problems.length === 0;
  // One that goes through another site has no password, and still it is good to know who it is for.
  if (isDone && !(await needs.known())) {
    await needs.keep({ sites: [site], username, password: undefined });
  }
  const secret = await needs.known();
  return { ...done, ...(secret && { secret }) };
}

/** What the command that goes on has to say once more. */
const again = (names: string[], given: Record<string, string>) =>
  names
    .filter((name) => Object.hasOwn(given, name))
    .map((name) => `${name}=${inQuotes(given[name] ?? '')}`);
const isWho = (name: string) => name === 'email' || name === 'username';
/** What the login knows about its owner need not be said again. */
const whoIs = (username: string | undefined, wanted: string[]): Record<string, string> =>
  Object.fromEntries(
    wanted
      .filter((one) => username && (one === 'username' || (one === 'email' && isEmail(username))))
      .map((one) => [one, username ?? '']),
  );
const isEmail = (text: string) => text.includes('@');

function rest(way: Shortcut, site: string): Doing[] {
  return ownsOf(way.steps).includes('code from email') ? fromCode(way, site) : [];
}

/** Some sites want both, and only one of them to sign in. */
async function usernameOf(
  needs: Needs,
  url: string,
  { email, username }: Record<string, string>,
): Promise<string | undefined> {
  if (!email || !username) return email ?? username;
  const ways = (await needs.waysTo('signIn', url))?.ways ?? [];
  return ways.some(({ steps }) => ownsOf(steps).includes('username')) ? username : email;
}

/** A second try goes on with the login of the first. */
function checkSame(
  { kind, sites, username: had }: SecretInfo,
  { url, username, name }: { url: string; username: string | undefined; name: string },
): void {
  const isHere = kind === 'login' && sites.some((one) => siteCovers(one, url));
  if (isHere && (had === username || !had || !username)) return;
  const what = isHere ? `the login of ${had}` : `for ${sites.join(', ')}`;
  throw new MatchaError('BAD_INPUT', `${name} is ${what}. Take another name for this one.`);
}

const nobodyWrote = (host: string) =>
  new MatchaError(
    'NOT_FOUND',
    `Nobody wrote down yet how to make an account on ${host}, and Matcha does not guess that. Do it step by step this time, and then write it down.`,
    { next: 'docs sign-up' },
  );
