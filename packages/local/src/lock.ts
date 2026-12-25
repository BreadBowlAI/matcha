import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { MatchaError } from '@matcha/protocol';

/** Process numbers get used again, always so in a container. This tells two runs apart. */
const me = `${process.pid} ${randomUUID()}`;

/**
 * Makes sure only one process holds something. A lock left behind by a crash is cleared.
 * Returns the way to let go.
 */
export async function takeLock(lock: string, busy: string): Promise<() => Promise<void>> {
  await mkdir(dirname(lock), { recursive: true, mode: 0o700 });
  const mine = `${lock}.${randomUUID()}`;
  await writeFile(mine, me, { mode: 0o600 });
  try {
    for (const lastTry of [false, true]) {
      // A link appears all at once, so nobody ever reads a half-written lock.
      if (await linked(mine, lock)) return () => rm(lock, { force: true });
      const holder = await readFile(lock, 'utf8').catch(() => undefined);
      if (lastTry || (holder && isRunning(holder))) break;
      if (holder) await clear(lock, holder);
    }
  } finally {
    await rm(mine, { force: true });
  }
  throw new MatchaError('ENV_BUSY', busy);
}

/** Removes a dead lock, unless someone else has just replaced it with a live one. */
async function clear(lock: string, holder: string): Promise<void> {
  const old = `${lock}.${randomUUID()}`;
  await rename(lock, old).catch(() => {});
  const moved = await readFile(old, 'utf8').catch(() => holder);
  if (moved !== holder) await linked(old, lock);
  await rm(old, { force: true });
}

const linked = (from: string, to: string) =>
  link(from, to).then(
    () => true,
    (error: unknown) => {
      if (codeOf(error) === 'EEXIST') return false;
      throw error;
    },
  );

function isRunning(holder: string): boolean {
  const pid = Number(holder.split(' ')[0]);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return holder === me;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) === 'EPERM';
  }
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
