import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Environment, EnvironmentStore } from '@matcha/core';
import { environmentId, MatchaError } from '@matcha/protocol';
import { z } from 'zod';

const schema = z.object({
  tenant: z.string(),
  id: environmentId,
  settings: z.object({
    locale: z.string().optional(),
    timezone: z.string().optional(),
    screen: z.object({ width: z.number().int(), height: z.number().int() }).optional(),
  }),
});

/** One folder per environment. This store is for one owner, so the tenant is always the same. */
export class FolderEnvironments implements EnvironmentStore {
  readonly #root: string;

  constructor(root: string) {
    this.#root = root;
  }

  folder(id: string): string {
    return join(this.#root, environmentId.parse(id));
  }

  async list(tenant: string): Promise<Environment[]> {
    const names = await readdir(this.#root).catch(() => []);
    const all = await Promise.all(names.sort().map((name) => this.#read(name)));
    return all.filter((item) => item !== undefined && item.tenant === tenant) as Environment[];
  }

  async create(environment: Environment): Promise<void> {
    const parsed = schema.safeParse(environment);
    if (!parsed.success) throw new MatchaError('BAD_INPUT', z.prettifyError(parsed.error));
    const folder = this.folder(environment.id);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    try {
      const text = `${JSON.stringify(parsed.data, null, 2)}\n`;
      await writeFile(join(folder, 'environment.json'), text, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (codeOf(error) !== 'EEXIST') throw error;
      throw new MatchaError('BAD_INPUT', `${environment.id} already exists.`);
    }
  }

  async lease(tenant: string, id: string) {
    const environment = await this.#read(id);
    if (environment?.tenant !== tenant) {
      throw new MatchaError('NOT_FOUND', `There is no environment called ${id}.`);
    }
    const lock = join(this.folder(id), 'lock');
    await takeLock(lock, id);
    return { environment, release: () => rm(lock, { force: true }) };
  }

  async #read(id: string): Promise<Environment | undefined> {
    if (!environmentId.safeParse(id).success) return undefined;
    try {
      const text = await readFile(join(this.folder(id), 'environment.json'), 'utf8');
      return schema.parse(JSON.parse(text));
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    }
  }
}

/** The lock holds a process number, so one left behind by a crash can be cleared. */
async function takeLock(lock: string, id: string): Promise<void> {
  for (const lastTry of [false, true]) {
    try {
      await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
      return;
    } catch (error) {
      if (codeOf(error) !== 'EEXIST') throw error;
    }
    const holder = Number(await readFile(lock, 'utf8').catch(() => ''));
    if (lastTry || isRunning(holder)) break;
    await rm(lock, { force: true });
  }
  throw new MatchaError('ENV_BUSY', `${id} is already open in another Matcha.`);
}

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) === 'EPERM';
  }
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
