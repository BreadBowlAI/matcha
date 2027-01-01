import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Censor, type Environment, type Runner, type RunnerHost, sealed } from '@matcha/core';
import { isPrivate, privateHostRules } from '@matcha/courier';
import { MatchaError } from '@matcha/protocol';
import { chromium } from 'playwright-core';
import { censored } from './censored.ts';
import { explain } from './explain.ts';
import { hasScreen, openOrdinary } from './ordinary.ts';
import { OwnChromium } from './own-chromium.ts';
import { keepQuiet } from './quiet.ts';
import { ChromiumRunner } from './runner.ts';
import { readSession, writeSession } from './session.ts';
import { type Unseen, unseenPlace } from './unseen.ts';

export interface ChromiumOptions {
  /** Where an environment keeps its browser files. Treat this folder like a password. */
  folder: (environment: Environment) => string;
  /** The Chromium to use. Leave out for the one that Matcha gets by itself. */
  executablePath?: string | undefined;
  /** How it gets that one. */
  own?: OwnChromium | undefined;
  allowPrivateNetwork?: boolean | undefined;
  /** Turns off Chromium's own protection. For testing only. */
  unsafeNoSandbox?: boolean | undefined;
  saveEveryMs?: number | undefined;
  /** Can a person see a window here? Left out: it looks for a screen itself. */
  screen?: boolean | undefined;
  /** False: the agent's browser has no window at all. Left out: one that nobody sees, where it can. */
  window?: boolean | undefined;
}

/** Runs one Chromium per environment on this machine. */
export function chromiumHost(options: ChromiumOptions): RunnerHost {
  /** What is behind each sealed door, for the one thing that may not come out of it. */
  const behind = new WeakMap<Runner, { runner: ChromiumRunner; environment: Environment }>();
  const sessionFile = (folder: string) => join(folder, 'session.json');
  const own = options.own ?? new OwnChromium();
  const canShow = options.screen ?? hasScreen();
  const pathOf = async () => options.executablePath || (await own.path());
  const sessionOf = (environment: Environment) =>
    readSession(sessionFile(options.folder(environment)), `the environment ${environment.id}`);
  /** Stops it, and opens its logins and this tab for a person. */
  const lend: RunnerHost['lend'] = async (from, tab) => {
    const { runner, environment } = behind.get(from) ?? {};
    if (!runner || !environment) throw new Error('That runner is not from this host.');
    const address = tab && runner.addressesIn(tab)[0];
    await runner.stop();
    const folder = options.folder(environment);
    const profile = join(folder, 'profile');
    await forgetTabs(profile);
    await prepare(profile, 'person');
    // No rules about this network here: a person goes where they want, and the agent sees none of it.
    const lent = await openOrdinary(await pathOf(), {
      ...{ profile, address, env: withShortTemp(process.env) },
      args: [
        ...['--hide-crash-restore-bubble', KEEP_COOKIES, KEEP_WHEN_CLOSED],
        // The one that Matcha drives has these too. Otherwise neither can read the other's cookies.
        ...['--password-store=basic', '--use-mock-keychain'],
        ...(options.unsafeNoSandbox ? ['--no-sandbox'] : []),
      ],
    });
    // What the person does now counts, so nothing from before may go on top of it.
    const session = await sessionOf(environment);
    const tabs = session.tabs.map(({ storage, ...one }) =>
      one.id === tab || !storage ? one : { ...one, storage },
    );
    await writeSession(sessionFile(folder), { ...session, tabs, cookies: [], front: tab });
    return lent;
  };
  return {
    ...(canShow && { lend }),
    async start({ environment, secrets, toHide, keep, manifests }) {
      const executablePath = await pathOf();
      const folder = options.folder(environment);
      // Before anything starts, because a newer Matcha may have written it.
      const session = await sessionOf(environment);
      const profile = join(folder, 'profile');
      await prepare(profile, 'agent');
      const files = join(folder, 'files');
      // What was still in there after a crash belongs to nobody any more.
      await rm(files, { recursive: true, force: true });
      await mkdir(files, { recursive: true, mode: 0o700 });
      const { locale, timezone, screen } = environment.settings;
      await forgetTabs(profile);
      const { env, rules } = wayOut(process.env);
      if (!options.allowPrivateNetwork) rules.push(privateHostRules(await ownNames()));
      const launch = (place?: Unseen) => {
        const context = chromium.launchPersistentContext(profile, {
          headless: !place,
          chromiumSandbox: !options.unsafeNoSandbox,
          acceptDownloads: true,
          downloadsPath: files,
          // Playwright would close Chromium at once. Matcha saves first, then closes it.
          handleSIGINT: false,
          handleSIGTERM: false,
          handleSIGHUP: false,
          viewport: screen ?? { width: 1280, height: 800 },
          executablePath,
          env: { ...withShortTemp(env), ...place?.env },
          args: [
            ...(place?.args ?? []),
            `--host-resolver-rules=${rules.join(', ')}`,
            KEEP_COOKIES,
            // Otherwise it draws what moves a frame further than where it says that it is, and then a
            // cover in a picture is beside what it should hide.
            '--disable-threaded-animation',
            // Someone works on this computer, and a page may start a video.
            '--mute-audio',
            // They would take a piece of every page.
            '--hide-scrollbars',
          ],
          ...(locale && { locale }),
          ...(timezone && { timezoneId: timezone }),
        });
        place?.hide(profile);
        return context;
      };
      let place = options.window === false ? undefined : await unseenPlace(folder);
      const context = await launch(place)
        .catch((error: Error) => {
          if (!place) throw error;
          // It can still do most things without one.
          place.end();
          place = undefined;
          return launch();
        })
        .catch((error: Error) => {
          throw new MatchaError('INTERNAL', explain(error.message, executablePath));
        });
      context.once('close', () => place?.end());
      if (place) keepQuiet(context, place);
      await place?.ready(context.pages()[0]);
      const censor = new Censor();
      censor.follow(await manifests());
      const runner = new ChromiumRunner({
        name: environment.id,
        context,
        secrets,
        toHide,
        keep,
        censor,
        files,
        sessionFile: sessionFile(folder),
        session,
        allowPrivate: options.allowPrivateNetwork ?? false,
        saveEveryMs: options.saveEveryMs ?? 15_000,
        learns: !environment.only_me,
        hasWindow: place !== undefined,
      });
      await runner.restore().catch(async (error) => {
        // Otherwise it stays, with nobody to close it.
        await context.close();
        throw error;
      });
      const door = sealed(censored(runner, censor, manifests), () => runner.toHide());
      behind.set(door, { runner, environment });
      return door;
    },
    async copy(from, to, sites) {
      const runner = behind.get(from)?.runner;
      if (!runner) throw new Error('That runner is not from this host.');
      const folder = options.folder(to);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      return runner.copyTo(sessionFile(folder), sites);
    },
  };
}

/**
 * Chromium keeps a socket in there, and ends without a word when it can't. The whole way to a socket
 * has at most 103 letters, and 46 of them are Chromium's own.
 */
const LONGEST_TEMP = 57;

/** Where Chromium looks for the way out, when a network has only one. */
const PROXIES = ['http_proxy', 'https_proxy', 'all_proxy'].flatMap((name) => [
  name,
  name.toUpperCase(),
]);

/**
 * That way can be on this machine or network, where nothing may lead. Then it gets a name that only
 * the browser knows, so that it is found, and what else is there is not.
 */
export function wayOut(given: NodeJS.ProcessEnv): { env: NodeJS.ProcessEnv; rules: string[] } {
  const env = { ...given };
  const rules: string[] = [];
  for (const name of PROXIES) {
    const text = env[name];
    const proxy = text && URL.parse(text.includes('://') ? text : `http://${text}`);
    if (!proxy || !isPrivate(proxy.hostname)) continue;
    const known = `way-out-${rules.length}.invalid`;
    rules.push(`MAP ${known} ${proxy.hostname}`);
    proxy.hostname = known;
    env[name] = proxy.href;
  }
  return { env, rules };
}

/** Or it forgets the cookies without an end date when it closes, and with those many logins. */
const KEEP_COOKIES = '--restore-last-session';

/**
 * And that one does not count any more when a person closes the last window. This does. There is a setting
 * for it too, but on a Mac, Chromium undoes that when someone else has written it.
 */
const KEEP_WHEN_CLOSED = '--enable-features=SessionRestoreInfobar:continue_session/true';

/**
 * That one also brings back the tabs, and Matcha opens them itself. Chromium keeps them in "Sessions", and
 * newer ones in "Sessions_Encrypted" too. "Session Storage" is something else, and stays.
 */
async function forgetTabs(profile: string): Promise<void> {
  const folder = join(profile, 'Default');
  const all = await readdir(folder).catch(() => []);
  const those = all.filter((name) => name.startsWith('Sessions'));
  await Promise.all(those.map((name) => rm(join(folder, name), { recursive: true, force: true })));
}

export const withShortTemp = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  tmpdir().length > LONGEST_TEMP ? { ...env, TMPDIR: '/tmp' } : env;

/** What this machine calls itself, and others on its network, without asking anyone. */
async function ownNames(): Promise<string[]> {
  const text = await readFile('/etc/hosts', 'utf8').catch(() => '');
  const names = text.split('\n').flatMap((line) => {
    const [address = '', ...those] = line.replace(/#.*/, '').trim().split(/\s+/);
    // Some people keep a long list of ads here, that lead nowhere.
    return address !== '0.0.0.0' && isPrivate(address) ? those : [];
  });
  return [hostname(), ...names.slice(0, 200)];
}

/**
 * What a page can ask of the person in front of the browser. For an agent there is nobody, and the page
 * would wait for ever.
 */
const QUESTIONS = [
  ...['notifications', 'geolocation', 'media_stream_camera', 'media_stream_mic', 'clipboard'],
  ...['midi', 'midi_sysex', 'usb_guard', 'serial_guard', 'hid_guard', 'bluetooth_guard'],
  ...['file_system_read_guard', 'file_system_write_guard', 'local_fonts', 'idle_detection'],
  ...['window_placement', 'local_network_access', 'local_network', 'loopback_network'],
];
const NO = 2;

/**
 * Chromium wants to help with passwords and forms. It asks Google whether a password was leaked,
 * and if so it opens a warning that nobody sees here and that takes every click from then on.
 * Matcha has a vault for this, so all of it is off. For an agent, so is what waits for a person.
 */
async function prepare(profile: string, who: 'agent' | 'person'): Promise<void> {
  const file = join(profile, 'Default', 'Preferences');
  await mkdir(join(profile, 'Default'), { recursive: true, mode: 0o700 });
  const old = await readFile(file, 'utf8')
    .then(JSON.parse)
    .catch(() => ({}));
  const isAgent = who === 'agent';
  const settings = {
    ...old,
    credentials_enable_service: false,
    profile: {
      ...old.profile,
      password_manager_enabled: false,
      password_manager_leak_detection: false,
      default_content_setting_values: isAgent
        ? Object.fromEntries(QUESTIONS.map((name) => [name, NO]))
        : {},
    },
    autofill: { ...old.autofill, profile_enabled: false, credit_card_enabled: false },
    printing: { ...old.printing, enabled: !isAgent },
  };
  await writeFile(file, JSON.stringify(settings), { mode: 0o600 });
}
