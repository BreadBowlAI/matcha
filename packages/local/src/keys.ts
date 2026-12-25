import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Access, Principal } from '@matcha/core';
import { environmentId, MatchaError } from '@matcha/protocol';
import { z } from 'zod';

const storedKey = z.object({
  agent: z.string().min(1),
  environments: z.union([z.literal('all'), z.array(environmentId).min(1)]),
  may: z.enum(['read', 'act']),
  hash: z.string(),
});
export type KeyInfo = Omit<z.output<typeof storedKey>, 'hash'>;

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

  async #read() {
    try {
      return z.array(storedKey).parse(JSON.parse(await readFile(this.#path, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async #write(keys: z.output<typeof storedKey>[]) {
    await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
    const text = `${JSON.stringify(z.array(storedKey).parse(keys), null, 2)}\n`;
    await writeFile(`${this.#path}.new`, text, { mode: 0o600 });
    await rename(`${this.#path}.new`, this.#path);
  }
}

const fingerprint = (key: string) => createHash('sha256').update(key).digest('hex');

const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
