import { z } from 'zod';
import { environmentId, MOST_TAGS, secretName, tagName } from './operations.ts';

/**
 * How a vault is written down, on one machine and in the cloud.
 * What people save with this must open forever. Read docs/11-vault-protocol.md before you change it.
 */
export const VAULT_FORMAT = 2;

/** Ids are part of what is sealed, so they hold nothing that could be read in two ways. */
export const vaultId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Makes one-time codes, like an authenticator app does. */
export const codeSeed = z.strictObject({
  /** What sites call the "setup key", in capitals and without spaces. */
  secret: z.string(),
  digits: z.number(),
  /** Seconds until the next code. */
  period: z.number(),
  algorithm: z.enum(['SHA-1', 'SHA-256', 'SHA-512']),
});
export type CodeSeed = z.output<typeof codeSeed>;

export const passkey = z.strictObject({
  id: z.string(),
  /** The only site it works on. The browser itself makes sure of that. */
  site: z.string(),
  /** The private half, as PKCS#8 in base64. */
  key: z.string(),
  user: z.string(),
  /** How often it was used. Sites notice when this goes down. */
  count: z.number(),
});
export type Passkey = z.output<typeof passkey>;

/**
 * One account somewhere, with every way to prove it is yours. Or one key for an API.
 * Only a runner, or the person it belongs to, may hold one of these.
 */
export const secret = z.strictObject({
  name: secretName,
  kind: z.enum(['login', 'api_key']),
  sites: z.array(z.string()).min(1),
  username: z.string().optional(),
  /** The password, or the key. */
  value: z.string().optional(),
  code: codeSeed.optional(),
  passkeys: z.array(passkey).optional(),
  /** The sign-in page that worked last time. */
  page: z.string().optional(),
  /** What it is for, like a project. Who may use it is something else: `environments`. Since format 2. */
  tags: z.array(tagName).max(MOST_TAGS).optional(),
});
export type Secret = z.output<typeof secret>;

/** A secret as a vault keeps it. */
export const vaultItem = secret.extend({
  /** Random, and never changes. The name may. */
  id: vaultId,
  /** Who may use it. Empty when its only environment was thrown away. */
  environments: z.array(environmentId),
  /** Only the person sees this. */
  note: z.string().optional(),
  /** What `value` was before, newest first. */
  past: z.array(z.strictObject({ value: z.string(), until: z.iso.datetime() })).max(10),
  made_at: z.iso.datetime(),
  changed_at: z.iso.datetime(),
});
export type VaultItem = z.output<typeof vaultItem>;

/** An item as the database sees it: closed. */
export const box = z.strictObject({
  id: vaultId,
  /** The vault's revision when this was written. */
  revision: z.int().positive(),
  /** Missing when the item was deleted. */
  sealed: z.base64().optional(),
});
export type Box = z.output<typeof box>;

/** One way to open a vault: the vault key, sealed with the key of someone who may have it. */
export const lock = z.strictObject({
  /** Whose it is, like "person", "paper" or "machine". */
  holder: vaultId,
  /** What they need to find their own key again. It is no secret. */
  hint: z.string().optional(),
  sealed: z.base64(),
});
export type Lock = z.output<typeof lock>;

/** What has to be readable before a vault is open. */
export const vaultHead = z.strictObject({
  format: z.literal([1, VAULT_FORMAT]),
  /** Which vault key this is. A new key gets a new name. */
  key: vaultId,
  /** One for each holder. */
  locks: z
    .array(lock)
    .min(1)
    .refine((locks) => new Set(locks.map(({ holder }) => holder)).size === locks.length),
});
export type VaultHead = z.output<typeof vaultHead>;
