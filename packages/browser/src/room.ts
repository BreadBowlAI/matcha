import { Worker as Thread } from 'node:worker_threads';
import type { Ended, OpenRoom, Room } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import { type Browser, chromium, type Page } from 'playwright-core';
import { explain } from './explain.ts';
import { withShortTemp } from './host.ts';
import { INSIDE } from './room-inside.ts';

export interface ChromiumRoomOptions {
  executablePath: () => Promise<string>;
  /** Turns off Chromium's own protection. For testing only. */
  unsafeNoSandbox?: boolean | undefined;
}

/**
 * Runs an automation in a browser of its own, that has nothing in it: no logins, no pages, no internet. In there it
 * runs in a worker, which can't even see the empty page around it. All that it can do is send a message to that
 * page, and the page passes it on. There are two walls around it, so that one of them may have a hole:
 *
 * - The page allows nothing. What begins in it inherits that.
 * - The browser can't reach any network. It finds no name, and all else would have to go through a door that is not
 *   there.
 */
export class ChromiumRoom implements Room {
  readonly #options: ChromiumRoomOptions;

  constructor(options: ChromiumRoomOptions) {
    this.#options = options;
  }

  async plain(code: string): Promise<string> {
    const answer = await plainOf(code);
    if ('plain' in answer) return answer.plain;
    // When whoever reads it breaks, Node adds some lines about itself.
    const [own = ''] = answer.problem.split('\nThis is caused by');
    const what = own.replaceAll(/\s+/g, ' ').trim();
    throw new MatchaError('BAD_INPUT', `This is no TypeScript that can run as it is: ${what}`, {
      next: 'docs automations',
    });
  }

  async open(code: string, ask: (asked: unknown) => Promise<unknown>): Promise<OpenRoom> {
    const executablePath = await this.#options.executablePath();
    const browser = await chromium
      .launch({
        executablePath,
        chromiumSandbox: !this.#options.unsafeNoSandbox,
        args: NO_WAY_OUT,
        env: withShortTemp(withoutOurs(process.env)),
        // Matcha closes it, and its own end closes it too.
        ...{ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false },
      })
      .catch((error: Error) => {
        throw new MatchaError('INTERNAL', explain(error.message, executablePath));
      });
    try {
      return await startIn(browser, code, ask);
    } catch (error) {
      await browser.close().catch(() => {});
      throw error;
    }
  }
}

const MOST_MS_TO_READ = 10_000;

/**
 * Some code is made so that whoever reads it never ends, or breaks, and then can't read anything again. So each one is
 * read in a thread of its own, and only that one goes with it.
 */
function plainOf(code: string): Promise<{ plain: string } | { problem: string }> {
  const thread = new Thread(READER, { eval: true, workerData: code, env: {} });
  return new Promise<{ plain: string } | { problem: string }>((resolve) => {
    const end = (problem: string) => resolve({ problem });
    const late = setTimeout(() => end('It takes too long to read.'), MOST_MS_TO_READ);
    thread.once('message', resolve);
    thread.once('error', ({ message }) => end(message));
    thread.once('exit', () => {
      clearTimeout(late);
      end('It can not be read.');
    });
  }).finally(() => void thread.terminate());
}

/** It is a text, so that it goes along wherever Matcha is packed. */
const READER = `
const { parentPort, workerData } = require('node:worker_threads');
const { stripTypeScriptTypes } = require('node:module');
// Node says each time that this is new.
process.emitWarning = () => {};
const read = () => {
  try {
    return { plain: stripTypeScriptTypes(workerData) };
  } catch (error) {
    return { problem: String(error && error.message) };
  }
};
parentPort.postMessage(read());`;

/** The key of a vault can be among those. */
const withoutOurs = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('MATCHA_')));

/** Names lead nowhere, and all else goes to a way out that does not exist. That holds for calls between people too. */
export const NO_WAY_OUT = [
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--proxy-server=http://no-way-out.invalid:1',
  // Without this one, what is on this computer needs no way out.
  '--proxy-bypass-list=<-loopback>',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--js-flags=--max-old-space-size=512',
  '--mute-audio',
];

/** Only a worker made here may start. That one can load and ask for nothing, and make no code out of a text. */
const ALLOWS = "default-src 'none'; script-src blob:; worker-src blob:; webrtc 'block'";

/** So much of what it says is enough to see what it did. */
const MOST_SAID = 200;
const MOST_IN_ONE = 2000;
/** Letters of what it gives back. A whole table fits in there a few times. */
const MOST_LETTERS = 20_000_000;
/** And of all else that it wants or says. */
const MOST_ASKED = 1_000_000;
/** Of all of it together. What waits for its turn has to be kept until then. */
const MOST_IN_ALL = 100_000_000;
/** More than that is code that calls and calls, and never listens. */
const MOST_MESSAGES = 50_000;

async function startIn(
  browser: Browser,
  code: string,
  ask: (asked: unknown) => Promise<unknown>,
): Promise<OpenRoom> {
  const context = await browser.newContext({ offline: true });
  await context.route('**/*', (route) => route.abort());
  const page = await context.newPage();
  const runs = new Map<number, { end: (ended: Ended) => void; said: string[] }>();
  let isOver: string | undefined;
  const endAll = (problem: string) => {
    isOver ??= problem;
    for (const { end, said } of runs.values()) end({ problem: isOver, said });
    runs.clear();
  };
  page.on('crash', () => endAll('It needed too much memory.'));
  browser.on('disconnected', () => endAll('It was stopped.'));

  let [count, letters] = [0, 0];
  const tooMuch = async () => {
    endAll('It said far too much at once.');
    await browser.close().catch(() => {});
    return undefined;
  };
  const heard = async (given: unknown) => {
    const text = String(given);
    count += 1;
    letters += text.length;
    const isMore = text.length > MOST_LETTERS || letters > MOST_IN_ALL;
    if (count > MOST_MESSAGES || isMore) return tooMuch();
    const one = JSON.parse(text) as Message;
    if (one.is !== 'gave' && text.length > MOST_ASKED) return tooMuch();
    const run = runs.get(Number(one.run));
    // A problem that belongs to no run is one of all of them.
    if (one.is === 'stopped' && one.run === -1) endAll(String(one.problem).slice(0, MOST_IN_ONE));
    if (!run) return undefined;
    if (one.is === 'said') {
      if (run.said.length < MOST_SAID) run.said.push(String(one.text).slice(0, MOST_IN_ONE));
      return undefined;
    }
    if (one.is === 'asked') {
      try {
        return JSON.stringify({ gives: await ask(one.asked) });
      } catch (error) {
        return JSON.stringify({ problem: (error as Error).message });
      }
    }
    runs.delete(Number(one.run));
    const { said } = run;
    if (one.is === 'gave') run.end({ gave: one.gave, said });
    if (one.is === 'stopped') {
      const problem = String(one.problem).slice(0, MOST_IN_ONE);
      run.end({ problem, line: Number(one.line) || undefined, said });
    }
    return undefined;
  };
  await page.exposeBinding(DOOR, (_, text) => heard(text));
  await page.setContent(`<meta http-equiv="content-security-policy" content="${ALLOWS}">`);
  const before = `(${INSIDE})(${JSON.stringify(NAME)}, async (matcha, console) => { "use strict"; `;
  const lines = before.split('\n').length - 1;
  const program = `${before}${code}\n}, ${lines});\n//# sourceURL=${NAME}`;
  await page.evaluate(startWorker, { program, door: DOOR });

  let last = 0;
  return {
    run: (given) =>
      new Promise((end) => {
        const run = last++;
        const said: string[] = [];
        if (isOver) return end({ problem: isOver, said });
        runs.set(run, { end, said });
        begin(page, run, given).catch(() => endAll('It was stopped.'));
      }),
    close: async () => {
      endAll('It was stopped.');
      await browser.close().catch(() => {});
    },
  };
}

const DOOR = 'passOn';
/** What an error calls the code that it is in. */
const NAME = 'automation.ts';

type Message =
  | { run: number; is: 'said'; text: unknown }
  | { run: number; is: 'asked'; asked: unknown }
  | { run: number; is: 'gave'; gave: unknown }
  | { run: number; is: 'stopped'; problem: unknown; line?: unknown };

/** In the page around it. It passes on what comes out, and gives back what comes of it. */
function startWorker({ program, door }: { program: string; door: string }): void {
  const around = globalThis as unknown as Record<string, unknown>;
  const passOn = around[door] as (text: string) => Promise<string | undefined>;
  const worker = new Worker(URL.createObjectURL(new Blob([program], { type: 'text/javascript' })));
  worker.onmessage = async ({ data: [id, text] }: MessageEvent<[number, string]>) => {
    const answer = await passOn(text);
    if (answer !== undefined) worker.postMessage([id, answer]);
  };
  worker.onerror = (event) => {
    void passOn(JSON.stringify({ run: -1, is: 'stopped', problem: event.message || 'It broke.' }));
  };
  around.begin = (run: number, given: object) => worker.postMessage([-1, run, given]);
}

const begin = (page: Page, run: number, given: Record<string, string>) =>
  page.evaluate(
    ([run, given]) =>
      (globalThis as unknown as { begin: (run: number, given: object) => void }).begin(run, given),
    [run, given] as const,
  );
