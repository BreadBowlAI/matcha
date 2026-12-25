import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  type ScryptOptions,
  scrypt,
} from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { type Secret, SHORTEST_SECRET, type Vault } from '@matcha/core';
import { checkSites, MatchaError, type SecretInfo } from '@matcha/protocol';
import { z } from 'zod';

const storedSecret = z.object({
  tenant: z.string(),
  environment: z.string(),
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'Use small letters, numbers and dashes.'),
  kind: z.enum(['login', 'api_key']),
  sites: z.array(z.string()).min(1),
  username: z.string().optional(),
  value: z.string().min(SHORTEST_SECRET, 'Too short to hide safely.'),
});
type StoredSecret = z.output<typeof storedSecret>;

const fileSchema = z.object({
  version: z.literal(1),
  salt: z.string(),
  iv: z.string(),
  tag: z.string(),
  data: z.string(),
});

const COST: ScryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

/** Secrets in one encrypted file. Names and allowed sites are encrypted too. */
export class FileVault implements Vault {
  readonly #path: string;
  readonly #passphrase: string;
  #key: { salt: string; key: Promise<Buffer> } | undefined;
  #changing: Promise<void> = Promise.resolve();

  constructor(options: { path: string; passphrase: string }) {
    if (options.passphrase.length < 8) {
      throw new MatchaError('BAD_INPUT', 'The vault passphrase needs at least 8 letters.');
    }
    this.#path = options.path;
    this.#passphrase = options.passphrase;
  }

  async names(tenant: string, environment: string): Promise<SecretInfo[]> {
    return (await this.granted(tenant, environment)).map(({ value: _, ...info }) => info);
  }

  async granted(tenant: string, environment: string): Promise<Secret[]> {
    return (await this.#read())
      .filter((item) => item.tenant === tenant && item.environment === environment)
      .map(({ name, kind, sites, username, value }) => ({
        name,
        kind,
        sites,
        value,
        ...(username !== undefined && { username }),
      }));
  }

  async put(tenant: string, environment: string, secret: Secret, replace: boolean): Promise<void> {
    const sites = checkSites(secret.sites);
    const parsed = storedSecret.safeParse({ ...secret, sites, tenant, environment });
    if (!parsed.success) {
      throw new MatchaError('BAD_INPUT', parsed.error.issues.map((i) => i.message).join(' '));
    }
    // One change at a time, so two at once can't lose one.
    const change = async () => {
      const all = await this.#read();
      const isSame = (item: StoredSecret) =>
        item.tenant === tenant && item.environment === environment && item.name === secret.name;
      if (!replace && all.some(isSame)) {
        throw new MatchaError('NEEDS_PERSON', `There is already a secret called ${secret.name}.`, {
          next: `ask secret "a new value for ${secret.name}" --name ${secret.name} --site ${secret.sites[0]}`,
        });
      }
      await this.#write([...all.filter((item) => !isSame(item)), parsed.data]);
    };
    this.#changing = this.#changing.catch(() => {}).then(change);
    return this.#changing;
  }

  /** Fails early if the passphrase is wrong. */
  async check(): Promise<void> {
    await this.#read();
  }

  async #read(): Promise<StoredSecret[]> {
    let text: string;
    try {
      text = await readFile(this.#path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const file = fileSchema.parse(JSON.parse(text));
    const key = await this.#keyFor(file.salt);
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(file.iv, 'base64'), {
        authTagLength: 16,
      });
      decipher.setAuthTag(Buffer.from(file.tag, 'base64'));
      const data = Buffer.concat([
        decipher.update(Buffer.from(file.data, 'base64')),
        decipher.final(),
      ]);
      return z.array(storedSecret).parse(JSON.parse(data.toString('utf8')));
    } catch {
      throw new MatchaError('NOT_ALLOWED', 'Wrong passphrase, or the vault file was changed.');
    }
  }

  async #write(secrets: StoredSecret[]): Promise<void> {
    const salt = this.#key?.salt ?? randomBytes(16).toString('base64');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', await this.#keyFor(salt), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(secrets), 'utf8'), cipher.final()]);
    const file: z.output<typeof fileSchema> = {
      version: 1,
      salt,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };
    await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
    await writeFile(`${this.#path}.new`, JSON.stringify(file), { mode: 0o600 });
    await rename(`${this.#path}.new`, this.#path);
  }

  /** Making the key is slow on purpose, so keep it while the salt stays the same. */
  #keyFor(salt: string): Promise<Buffer> {
    if (this.#key?.salt !== salt) {
      const key = new Promise<Buffer>((resolve, reject) => {
        scrypt(this.#passphrase, Buffer.from(salt, 'base64'), 32, COST, (error, made) =>
          error ? reject(error) : resolve(made),
        );
      });
      this.#key = { salt, key };
    }
    return this.#key.key;
  }
}
