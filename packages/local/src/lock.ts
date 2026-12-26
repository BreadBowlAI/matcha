import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MatchaError } from '@matcha/protocol';

/** What SQLite calls it when someone else has the lock. */
const SQLITE_BUSY = 5;

/**
 * Makes sure only one process holds something. Returns the way to let go. SQLite has the system hold
 * this lock, and the system lets go by itself when a process ends, however it ends. So there is
 * nothing to clear after a crash. The file stays empty.
 */
export async function takeLock(path: string, busy: string): Promise<() => Promise<void>> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const file = new DatabaseSync(path);
  try {
    file.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    file.close();
    if ((error as { errcode?: number }).errcode !== SQLITE_BUSY) throw error;
    throw new MatchaError('ENV_BUSY', busy);
  }
  return async () => {
    if (file.isOpen) file.close();
  };
}
