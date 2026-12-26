import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Access, Principal } from '@matcha/core';
import { checkFormat, environmentId, MatchaError } from '@matcha/protocol';
import { z } from 'zod';

/** Raise it when an older Matcha would do the wrong thing, like with a key that can run out. */
const FORMAT = 1;

export interface KeyInfo extends Pick<Principal, 'agent' | 'environments' | 'may'> {}
interface StoredKey extends KeyInfo {
  hash: string;
}

/** What is not known here is from a newer Matcha, and stays in the file. */
const storedKey: z.ZodType<StoredKey> = z.looseObject({
  agent: z.string().min(1),
  environments: z.union([z.literal('all'), z.array(environmentId).min(1)]),
  may: z.enum(['read', 'act']),
  hash: z.string(),
});

/** Agent keys in a file. Only a fingerprint is kept, so the file can't be used to log in. */
export class FileKeys implements Access {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  async authenticate(key: string): Promise<Principal | undefined> {
    const hash = fingerprint(key);
    const found = (await this.#read()).find((item) => sameHash(item.hash, hash));
    if (!found) return undefined;
    const { agent, environments, may } = found;
    return { tenant: 'local', agent, environments, may, key: hash };
  }

  /** Is this key still there, and may it act in this environment? A new one of the same name is not it. */
  async allows(key: string | undefined, env: string): Promise<boolean> {
    const found = (await this.#read()).find(({ hash }) => hash === key);
    if (found?.may !== 'act') return false;
    return found.environments === 'all' || found.environments.includes(env);
  }

  async list(): Promise<KeyInfo[]> {
    return (await this.#read()).map(({ hash: _, ...info }) => info);
  }

  /** Makes a key and returns it. This is the only time it can be seen. */
  async create(info: KeyInfo): Promise<string> {
    const keys = await this.#read();
    if (keys.some(({ agent }) => agent === info.agent)) {
      throw new MatchaError('BAD_INPUT', `There is already a key for ${info.agent}.`);
    }
    const key = `matcha_${randomBytes(32).toString('base64url')}`;
    await this.#write([...keys, { ...info, hash: fingerprint(key) }]);
    return key;
  }

  async remove(agent: string): Promise<void> {
    const keys = await this.#read();
    const left = keys.filter((item) => item.agent !== agent);
    if (left.length === keys.length) {
      throw new MatchaError('NOT_FOUND', `There is no key for ${agent}.`);
    }
    await this.#write(left);
  }

  async #read(): Promise<StoredKey[]> {
    try {
      const saved = JSON.parse(await readFile(this.#path, 'utf8'));
      checkFormat(saved?.format, FORMAT, 'the list of keys');
      // The first ones were just a list.
      return z.array(storedKey).parse(Array.isArray(saved) ? saved : saved?.keys);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async #write(all: StoredKey[]) {
    await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
    const keys = z.array(storedKey).parse(all);
    const text = `${JSON.stringify({ format: FORMAT, keys }, null, 2)}\n`;
    await writeFile(`${this.#path}.new`, text, { mode: 0o600 });
    await rename(`${this.#path}.new`, this.#path);
  }
}

const fingerprint = (key: string) => createHash('sha256').update(key).digest('hex');

const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
