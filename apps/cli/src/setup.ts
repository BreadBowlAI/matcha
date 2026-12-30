import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { MatchaError } from '@matcha/protocol';
import { type Here, hereFile, home, logFile, version } from './places.js';
import { running } from './reach.ts';
import { UsageError } from './words.ts';

/** For whoever sets up Matcha. An agent needs none of this. */
export const setupHelp = `Setting up

  matcha check
      Get Chromium if it isn't here yet, try it out, and say what to do when it
      does not work.
  matcha serve [--port 4319] [--listen 127.0.0.1] [--address https://…]
      Run Matcha until it is stopped. --address is how people reach it from
      elsewhere: links in "ask" start with it.
  matcha mcp [--folder <path>]
      For a program that takes tools (MCP) and starts them by itself. In Claude
      Code: claude mcp add --scope user matcha -- matcha mcp
      --folder is where files may come from and go to. Usually the project.
  matcha key new <agent> [--env <name>]... [--read-only]
      Make a key for an agent on another machine. Give it to the agent as
      MATCHA_KEY, together with MATCHA_URL.
  matcha key list
  matcha key remove <agent>
  matcha password
      Pick the password of the vault, before anyone opens a link. It gives a
      recovery code to write down.
  matcha stop
      Save everything and stop the Matcha that runs here.
  matcha update
      Get the newest Matcha and switch to it. Tabs and logins stay.`;

export const setup: Record<string, (words: string[]) => Promise<void>> = {
  async serve(words) {
    const { values } = parseArgs({
      args: words,
      options: {
        port: { type: 'string', default: '4319' },
        listen: { type: 'string', default: '127.0.0.1' },
        address: { type: 'string', default: process.env.MATCHA_ADDRESS },
        // For when a command starts it: the environment that it wants a browser in at once, if any.
        ready: { type: 'string' },
      },
    });
    if (values.address && !URL.canParse(values.address)) {
      throw new UsageError('--address must be a full address, like https://…', 'help serve');
    }
    const { serve } = await import('./serve.ts');
    const { listen, address, ready } = values;
    await serve({ port: Number(values.port), listen, address, ready });
  },

  async mcp(words) {
    const { values } = parseArgs({ args: words, options: { folder: { type: 'string' } } });
    const { plug } = await import('./plug.ts');
    await plug(values.folder);
  },

  async check() {
    const { browsers } = await import('./compose.ts');
    const folder = await mkdtemp(join(tmpdir(), 'matcha-check-'));
    try {
      const { runners, chromium } = browsers(() => folder);
      if (chromium) {
        const { isTTY } = process.stderr;
        const show = (far: string) =>
          isTTY && process.stderr.write(`\rGetting Chromium, the browser: ${far}  `);
        if (!isTTY) console.error('Getting Chromium, the browser.');
        await chromium.get(show).finally(() => isTTY && process.stderr.write('\n'));
      }
      const runner = await runners.start({
        environment: { tenant: 'local', id: 'check', settings: {} },
        secrets: async () => [],
        toHide: async () => [],
        keep: async () => {},
        manifests: async () => [],
      });
      await runner.stop();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    console.log(`Matcha ${version} works.`);
  },

  async stop() {
    console.log((await saveAndStop()) ? 'Saved and stopped.' : 'Matcha is not running here.');
  },

  async update() {
    const { getNewest } = await import('./update.ts');
    const found = await getNewest();
    if (!found) return console.log(`Matcha ${version} is the newest.`);
    // The next command starts the new one.
    await saveAndStop();
    console.log(`You have Matcha ${found} now. Your tabs and logins are still there.`);
  },

  async key(words) {
    const { values, positionals } = parseArgs({
      args: words,
      allowPositionals: true,
      options: {
        env: { type: 'string', multiple: true },
        'read-only': { type: 'boolean', default: false },
      },
    });
    const { keysIn } = await import('./compose.ts');
    const keys = keysIn(home());
    const [what, agent = ''] = positionals;
    if (what === 'list') {
      for (const { agent: name, environments, may } of await keys.list()) {
        console.log(`${name}  ${may}  ${[environments].flat().join(', ')}`);
      }
    } else if (what === 'new' && agent) {
      const may = values['read-only'] ? 'read' : 'act';
      const key = await keys.create({ agent, environments: values.env ?? 'all', may });
      console.error('Copy this key now. It will not be shown again.');
      console.log(key);
    } else if (what === 'remove' && agent) {
      await keys.remove(agent);
      console.log('Removed.');
    } else {
      throw new UsageError(
        'Say "key new <agent>", "key list" or "key remove <agent>".',
        'help key',
      );
    }
  },

  async password() {
    const { vaultIn } = await import('./compose.ts');
    const vault = await vaultIn(home());
    if (await vault.known('local')) {
      throw new MatchaError('NOT_ALLOWED', 'There is a password already. Change it in the vault.', {
        next: 'vault',
      });
    }
    const { recovery } = await vault.choose('local', await askHidden('A password only you know: '));
    console.log(`Saved. This is your recovery code:

  ${recovery}

Write it on paper. If you forget your password, it is the only way back in.`);
  },
};

/** Stops the Matcha that runs here, when everything is saved. False when none runs. */
async function saveAndStop(): Promise<boolean> {
  const here = await running();
  if (!here) return false;
  process.kill(here.pid, 'SIGTERM');
  const fail = (what: string) =>
    new MatchaError('INTERNAL', `Matcha ${what}. Its log is ${logFile()}`);
  for (const deadline = Date.now() + 30_000; Date.now() < deadline; await sleep(50)) {
    const isGone = !isAlive(here.pid);
    if (await isSaved(here)) return true;
    if (isGone) throw fail('stopped before everything was saved');
  }
  throw fail('is still saving');
}

/**
 * Matcha takes its file away when it is done. The list of processes doesn't tell that: in a
 * container, one that has ended can stay in there for ever.
 */
async function isSaved({ proof }: Here): Promise<boolean> {
  return !(await readFile(hereFile(), 'utf8').catch(() => '')).includes(proof);
}

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** Asks for something private without showing it. Reads one line when input is piped in. */
async function askHidden(question: string): Promise<string> {
  process.stderr.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = process.stdin.isTTY;
  const lines = createInterface({ input: process.stdin, output: silent, terminal });
  try {
    for await (const line of lines) return line;
    throw new MatchaError('BAD_INPUT', 'Nothing was typed.');
  } finally {
    lines.close();
    if (terminal) process.stderr.write('\n');
  }
}
