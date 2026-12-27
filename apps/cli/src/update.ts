import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { stat, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { MatchaError } from '@matcha/protocol';
import { home, name, version } from './places.js';

const NEWEST = 'https://github.com/BreadBowlAI/matcha/releases/latest/download';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Computers sleep, so one long wait would come late. */
const LOOK_MS = 60 * 60 * 1000;

/** Someone who works on Matcha has the source, and gets it with git. */
const isInstalled = name === 'matcha';

/** The install script of the newest Matcha. It says which one that is, and what its file must be. */
interface Newest {
  version: string;
  script: string;
}

export const isNewer = (one: string, than: string) =>
  one.localeCompare(than, 'en', { numeric: true }) > 0;

/** With curl, like the first time: that knows the proxy and the certificates of this computer. */
async function newest(): Promise<Newest> {
  const address = `${process.env.MATCHA_DOWNLOAD || NEWEST}/install.sh`;
  const { stdout: script } = await promisify(execFile)('curl', [
    ...['-fsSL', '--max-time', '60', address],
  ]).catch(({ stderr, message }) => {
    throw new MatchaError(
      'NOT_DONE',
      `Could not ask what the newest Matcha is. Nothing was changed.\n${(stderr || message).trim()}`,
    );
  });
  const found = /^version='(\d+\.\d+\.\d+)'$/m.exec(script)?.[1];
  if (found) return { version: found, script };
  throw new MatchaError('NOT_DONE', `${address} is not a Matcha. Nothing was changed.`);
}

/** Puts the newest Matcha in place, and says which one that is. Nothing when this one is it. */
export async function getNewest(): Promise<string | undefined> {
  if (!isInstalled) {
    throw new MatchaError(
      'NOT_SUPPORTED',
      'This Matcha runs from its source. Update that with git.',
    );
  }
  const { version: found, script } = await newest();
  if (!isNewer(found, version)) return undefined;
  // The Node that runs this is good enough. Another one that comes first may be too old.
  const PATH = [dirname(process.execPath), process.env.PATH].join(delimiter);
  const shell = spawn('sh', {
    env: { ...process.env, PATH },
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  shell.stdin.on('error', () => {}); // It stopped before it had read all of it. "close" says how.
  shell.stdin.end(script);
  const [code] = await once(shell, 'close');
  if (code === 0) return found;
  throw new MatchaError('NOT_DONE', `Could not switch to Matcha ${found}. Why is above.`);
}

/** Asks once a day which Matcha is the newest, and tells when that is not this one. */
export function watchForNewer(tell: (line: string) => void): void {
  if (!isInstalled || process.env.MATCHA_NO_UPDATE_CHECK === '1') return;
  /** When it asked last. Matcha can start many times a day. */
  const file = join(home(), 'asked-for-newer');
  const look = async () => {
    const last = await stat(file).catch(() => undefined);
    if (last && Date.now() - last.mtimeMs < DAY_MS) return;
    await writeFile(file, '');
    const { version: found } = await newest();
    if (isNewer(found, version)) {
      tell(`Matcha ${found} is out. A person can get it with: matcha update`);
    }
  };
  // Without the internet there is nothing to tell. It asks again the next day.
  const quietly = () => look().catch(() => {});
  quietly();
  setInterval(quietly, LOOK_MS).unref();
}
