import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  type ScryptOptions,
  scrypt,
} from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { type Passkey, type Secret, SHORTEST_SECRET, secretInfo, type Vault } from '@matcha/core';
import { checkSites, MatchaError, siteCovers } from '@matcha/protocol';
import { z } from 'zod';

const storedSecret = z.object({
  tenant: z.string(),
  /** Who may use it. Empty when its only environment was thrown away. */
  environments: z.array(z.string()),
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'Use small letters, numbers and dashes.'),
  kind: z.enum(['login', 'api_key']),
  sites: z.array(z.string()).min(1),
  username: z.string().optional(),
  value: z.string().min(SHORTEST_SECRET, 'Too short to hide safely.').optional(),
  code: z
    .object({
      secret: z.string(),
      digits: z.number(),
      period: z.number(),
      algorithm: z.enum(['SHA-1', 'SHA-256', 'SHA-512']),
    })
    .optional(),
  passkeys: z
    .array(
      z.object({
        id: z.string(),
        site: z.string(),
        key: z.string(),
        user: z.string(),
        count: z.number(),
      }),
    )
    .optional(),
  page: z.string().optional(),
});
type StoredSecret = z.output<typeof storedSecret>;

const fileSchema = z.object({
  version: z.literal(2),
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

  async list(tenant: string) {
    return (await this.#read())
      .filter((item) => item.tenant === tenant)
      .map((item) => ({ ...secretInfo(item), environments: item.environments }));
  }

  async granted(tenant: string, environment: string): Promise<Secret[]> {
    return (await this.#read())
      .filter((item) => item.tenant === tenant && item.environments.includes(environment))
      .map(valuesOf);
  }

  async everything(tenant: string): Promise<Secret[]> {
    return (await this.#read()).filter((item) => item.tenant === tenant).map(valuesOf);
  }

  async put(tenant: string, environment: string, secret: Secret, replace = false): Promise<void> {
    const sites = checkSites(secret.sites);
    return this.#change((all) => {
      const old = all.find((item) => item.tenant === tenant && item.name === secret.name);
      if (old && !old.environments.includes(environment)) {
        throw new MatchaError(
          'NOT_ALLOWED',
          `There is a secret called ${secret.name}, but it is not shared with ${environment}. Pick another name, or share that one.`,
          { next: `secret share ${secret.name} --env ${environment}` },
        );
      }
      const made = replace || !old ? { ...old, ...given({ ...secret, sites }) } : add(old, secret);
      const passkeys = merge(old?.passkeys, secret.passkeys);
      const parsed = storedSecret.safeParse({
        ...made,
        tenant,
        environments: old?.environments ?? [environment],
        ...(passkeys.length > 0 && { passkeys }),
      });
      if (!parsed.success) {
        throw new MatchaError('BAD_INPUT', parsed.error.issues.map((i) => i.message).join(' '));
      }
      return [...all.filter((item) => item !== old), parsed.data];
    });
  }

  share(tenant: string, name: string, environment: string): Promise<void> {
    return this.#change((all) => {
      const found = this.#find(all, tenant, name);
      const environments = [...new Set([...found.environments, environment])];
      return all.map((item) => (item === found ? { ...found, environments } : item));
    });
  }

  leave(tenant: string, environment: string): Promise<void> {
    return this.#change((all) =>
      all.map((item) =>
        item.tenant === tenant
          ? { ...item, environments: item.environments.filter((id) => id !== environment) }
          : item,
      ),
    );
  }

  remove(tenant: string, name: string): Promise<void> {
    return this.#change((all) => {
      const found = this.#find(all, tenant, name);
      return all.filter((item) => item !== found);
    });
  }

  /** Fails early if the passphrase is wrong. */
  async check(): Promise<void> {
    await this.#read();
  }

  #find(all: StoredSecret[], tenant: string, name: string): StoredSecret {
    const found = all.find((item) => item.tenant === tenant && item.name === name);
    if (found) return found;
    throw new MatchaError('NOT_FOUND', `There is no secret called ${name}.`, { next: 'secrets' });
  }

  /** One change at a time, so two at once can't lose one. */
  #change(work: (all: StoredSecret[]) => StoredSecret[]): Promise<void> {
    const change = async () => this.#write(work(await this.#read()));
    this.#changing = this.#changing.catch(() => {}).then(change);
    return this.#changing;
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
      version: 2,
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

/** Adds what was missing to a secret. What is there already takes a person to change. */
function add(old: StoredSecret, secret: Secret): Omit<StoredSecret, 'tenant' | 'environments'> {
  const { value, code, username, page } = secret;
  const elsewhere = secret.sites.some(
    (site) => !old.sites.some((known) => siteCovers(known, `https://${site}`)),
  );
  const changes =
    old.kind !== secret.kind ||
    elsewhere ||
    (value !== undefined && old.value !== undefined) ||
    (code && old.code) ||
    (username && old.username && username !== old.username);
  if (changes) {
    throw new MatchaError('NEEDS_PERSON', `There is already a secret called ${old.name}.`, {
      next: `ask secret "a new value for ${old.name}" --name ${old.name} --site ${secret.sites[0]}`,
    });
  }
  return { ...old, ...given({ value, code, username, page }) };
}

/** The same passkey may only count up. */
function merge(old: Passkey[] = [], more: Passkey[] = []): Passkey[] {
  const all = new Map(old.map((passkey) => [passkey.id, passkey]));
  for (const passkey of more) {
    const known = all.get(passkey.id);
    const count = Math.max(known?.count ?? 0, passkey.count);
    all.set(passkey.id, { ...(known ?? passkey), count });
  }
  return [...all.values()];
}

/** Without what was left open, so it can't wipe out what is there. */
const given = <T extends object>(object: T) =>
  Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined)) as T;

const valuesOf = ({ tenant: _, environments: __, ...secret }: StoredSecret): Secret => secret;
