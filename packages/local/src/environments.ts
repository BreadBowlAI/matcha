import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Environment, EnvironmentStore } from '@matcha/core';
import { checkFormat, environmentId, MatchaError } from '@matcha/protocol';
import { z } from 'zod';
import { takeLock } from './lock.ts';

/** Raise it when an older Matcha would do the wrong thing with a new one. */
const FORMAT = 1;

const schema = z.object({
  tenant: z.string(),
  id: environmentId,
  settings: z.object({
    locale: z.string().optional(),
    timezone: z.string().optional(),
    screen: z.object({ width: z.number().int(), height: z.number().int() }).optional(),
  }),
  temporary: z.boolean().optional(),
  only_me: z.boolean().optional(),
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
      const text = `${JSON.stringify({ format: FORMAT, ...parsed.data }, null, 2)}\n`;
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
    return { environment, release: await takeLock(lock, `${id} is open in another Matcha.`) };
  }

  async delete(tenant: string, id: string): Promise<void> {
    const { release } = await this.lease(tenant, id);
    // Out of the way in one step, so half an environment is never found under this name.
    const gone = join(this.#root, `.deleted-${id}-${process.pid}`);
    await rename(this.folder(id), gone).catch(async (error) => {
      await release();
      throw error;
    });
    await rm(gone, { recursive: true, force: true, maxRetries: 5 });
  }

  async #read(id: string): Promise<Environment | undefined> {
    if (!environmentId.safeParse(id).success) return undefined;
    try {
      const text = await readFile(join(this.folder(id), 'environment.json'), 'utf8');
      const saved = JSON.parse(text);
      checkFormat(saved?.format, FORMAT, `the environment ${id}`);
      return schema.parse(saved);
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    }
  }
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
