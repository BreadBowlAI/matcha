import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { People } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import { z } from 'zod';

const schema = z.object({ salt: z.string(), hash: z.string() });

/** The one person this Matcha belongs to. Their code is kept as a slow fingerprint. */
export class FilePerson implements People {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  async known(): Promise<boolean> {
    return (await this.#read()) !== undefined;
  }

  async choose(_tenant: string, code: string): Promise<void> {
    if (await this.known()) throw new MatchaError('NOT_ALLOWED', 'There is a code already.');
    await this.set(code);
  }

  /** Replaces the code. For someone at the machine itself, never through a link. */
  async set(code: string): Promise<void> {
    if (code.length < 6) throw new MatchaError('BAD_INPUT', 'Use at least 6 letters or numbers.');
    const salt = randomBytes(16).toString('base64');
    const hash = (await fingerprint(code, salt)).toString('base64');
    await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
    await writeFile(`${this.#path}.new`, JSON.stringify({ salt, hash }), { mode: 0o600 });
    await rename(`${this.#path}.new`, this.#path);
  }

  async check(_tenant: string, code: string): Promise<boolean> {
    const saved = await this.#read();
    if (!saved) return false;
    return timingSafeEqual(Buffer.from(saved.hash, 'base64'), await fingerprint(code, saved.salt));
  }

  async #read() {
    try {
      return schema.parse(JSON.parse(await readFile(this.#path, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }
}

const fingerprint = (code: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    const cost = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
    scrypt(code, Buffer.from(salt, 'base64'), 32, cost, (error, made) =>
      error ? reject(error) : resolve(made),
    );
  });
