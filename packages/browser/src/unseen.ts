import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { keepHidden } from './mac.ts';

/** Where a browser can have a real window that nobody sees. Many sites stop one that has none. */
export interface Unseen {
  env: NodeJS.ProcessEnv;
  args: string[];
  /** Call it as soon as the browser with this profile starts, and not when it is ready. */
  hide(profile: string): void;
  /** For when that browser is gone. */
  end(): void;
}

/** Nothing where there is no way to do it. Then the browser goes without a window. */
export async function unseenPlace(folder: string): Promise<Unseen | undefined> {
  if (process.platform === 'darwin') return hiddenProgram();
  if (process.platform === 'linux') return pretendScreen(folder);
  return undefined;
}

function hiddenProgram(): Unseen {
  const over = new AbortController();
  return {
    env: {},
    args: [],
    hide: (profile) => void keepHidden(profile, over.signal).catch(() => {}),
    end: () => over.abort(),
  };
}

/** Bigger than what most people have, so that no page is cut off. */
const SIZE = '1920x1200x24';
const READY_MS = 5_000;

/** A screen that is only in memory, and only for this browser. It ends with its last window. */
async function pretendScreen(folder: string): Promise<Unseen | undefined> {
  const key = join(folder, 'screen');
  await writeFile(key, keyFor(randomBytes(16)), { mode: 0o600 });
  const args = ['-displayfd', '3', '-screen', '0', SIZE, '-nolisten', 'tcp', '-terminate'];
  const child = spawn('Xvfb', [...args, '-auth', key], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  });
  const name = await Promise.race([
    once(child.stdio[3] as NodeJS.ReadableStream, 'data').then(([data]) => String(data).trim()),
    once(child, 'exit').then(() => ''),
    sleep(READY_MS, ''),
  ]).catch(() => '');
  if (!name) {
    child.kill();
    return undefined;
  }
  return {
    env: { DISPLAY: `:${name}`, XAUTHORITY: key, WAYLAND_DISPLAY: undefined },
    args: ['--ozone-platform=x11'],
    hide: () => {},
    end: () => void child.kill(),
  };
}

/**
 * Without a key, everyone else on this machine could look at that screen. This is how the file with one
 * looks: for any address, any screen, the name of this kind of key, and the key.
 */
function keyFor(key: Buffer): Buffer {
  const part = (data: Buffer) => {
    const size = Buffer.alloc(2);
    size.writeUInt16BE(data.length);
    return Buffer.concat([size, data]);
  };
  const [any, none] = [Buffer.from([0xff, 0xff]), Buffer.alloc(0)];
  const name = Buffer.from('MIT-MAGIC-COOKIE-1');
  return Buffer.concat([any, part(none), part(none), part(name), part(key)]);
}
