import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Lent } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import { lastWindowClosed } from './mac.ts';

/** One that ends sooner than this never opened. */
const OPEN_MS = 1_000;
/** A page can ask "Leave this site?" when it is closed, and then nobody may be there to answer. */
const CLOSE_MS = 10_000;

/** Is there a screen that a window can go on? */
export const hasScreen = (): boolean =>
  process.platform === 'darwin' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);

interface Ordinary {
  /** The folder with the logins. */
  profile: string;
  args: string[];
  address?: string | undefined;
  env: NodeJS.ProcessEnv;
}

/**
 * Chromium the way a person starts it, with the logins in this profile. Matcha is not connected to it: it
 * can't look inside, and nothing in there comes from a program.
 */
export async function openOrdinary(
  path: string,
  { profile, args, address, env }: Ordinary,
): Promise<Lent> {
  const own = ['--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`];
  const all = [...own, ...args];
  // An address is never a flag, whatever a site has put in it.
  const child = spawn(path, [...all, '--', ...(address ? [address] : [])], {
    env,
    stdio: 'ignore',
  });
  const closed = once(child, 'close').then(() => {});
  const isOpen = await Promise.race([sleep(OPEN_MS, true), closed.then(() => false)]).catch(
    () => false,
  );
  if (!isOpen) throw new MatchaError('INTERNAL', 'The window did not open.');
  if (process.platform === 'darwin' && child.pid) {
    const over = new AbortController();
    void closed.then(() => over.abort());
    // If this doesn't work, they can still quit the program.
    void lastWindowClosed(child.pid, profile, over.signal)
      .then(() => child.kill('SIGTERM'))
      .catch(() => {});
  }
  return {
    closed,
    async close() {
      child.kill('SIGTERM');
      const isLate = await Promise.race([sleep(CLOSE_MS, true), closed.then(() => false)]);
      if (isLate) child.kill('SIGKILL');
      await closed;
    },
  };
}
