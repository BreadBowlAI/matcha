import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { KeyHolder } from '@matcha/core';
import {
  type Box,
  type Lock,
  MatchaError,
  VAULT_FORMAT,
  type VaultHead,
  type VaultItem,
  vaultHead,
  vaultItem,
} from '@matcha/protocol';

/** Seals and opens what a vault keeps. Every step is written down in docs/11-vault-protocol.md. */

const IV = 12;
const TAG = 16;
/** Items are filled up to a multiple of this, so a longer password doesn't show. */
const STEP = 256;

/** The one key that every item is sealed with. It is never saved, except inside a lock. */
export const newVaultKey = (): Uint8Array => randomBytes(32);
export const newId = (): string => randomBytes(12).toString('base64url');

export function sealItem(
  key: Uint8Array,
  vault: string,
  revision: number,
  item: VaultItem,
): Box & { sealed: string } {
  const text = Buffer.from(JSON.stringify(vaultItem.parse(item)));
  const full = Buffer.alloc(Math.ceil(text.length / STEP) * STEP, ' ');
  text.copy(full);
  const sealed = seal(key, itemPlace(vault, item.id, revision), full);
  return { id: item.id, revision, sealed };
}

/** The item, or undefined when it was deleted. */
export function openItem(key: Uint8Array, vault: string, box: Box): VaultItem | undefined {
  if (box.sealed === undefined) return undefined;
  const text = open(key, itemPlace(vault, box.id, box.revision), box.sealed);
  if (!text) {
    throw new MatchaError('NOT_ALLOWED', 'Something in the vault was changed from outside.');
  }
  return vaultItem.parse(JSON.parse(text.toString()));
}

/** Gives a holder a way in. */
export async function makeLock(
  vaultKey: Uint8Array,
  vault: string,
  holder: KeyHolder,
): Promise<Lock> {
  const { key, hint } = await holder.key(vault);
  const place = lockPlace(vault, holder.name);
  return {
    holder: holder.name,
    ...(hint !== undefined && { hint }),
    sealed: seal(lockKey(key, place), place, vaultKey),
  };
}

/** The vault key. Undefined when this holder has no lock here, or not the right key. */
export async function openLock(
  { locks }: Pick<VaultHead, 'locks'>,
  vault: string,
  holder: KeyHolder,
): Promise<Uint8Array | undefined> {
  const lock = locks.find((one) => one.holder === holder.name);
  if (!lock) return undefined;
  const { key } = await holder.key(vault, lock.hint);
  const place = lockPlace(vault, holder.name);
  return open(lockKey(key, place), place, lock.sealed);
}

/** Checks what came out of a store. */
export function readHead(head: unknown): VaultHead {
  const format = (head as VaultHead | null)?.format as number | undefined;
  if (typeof format === 'number' && format > VAULT_FORMAT) {
    throw new MatchaError('NOT_SUPPORTED', 'A newer Matcha made this vault. Update this one.');
  }
  return vaultHead.parse(head);
}

const itemPlace = (vault: string, id: string, revision: number) =>
  `matcha-vault:1:item:${vault}:${id}:${revision}`;
const lockPlace = (vault: string, holder: string) => `matcha-vault:1:lock:${vault}:${holder}`;

const lockKey = (key: Uint8Array, place: string) =>
  new Uint8Array(hkdfSync('sha256', key, '', place, 32));

/** `place` says where this belongs, so it can't be opened anywhere else. */
function seal(key: Uint8Array, place: string, data: Uint8Array): string {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG });
  cipher.setAAD(Buffer.from(place));
  const closed = [iv, cipher.update(data), cipher.final(), cipher.getAuthTag()];
  return Buffer.concat(closed).toString('base64');
}

function open(key: Uint8Array, place: string, sealed: string): Buffer | undefined {
  const all = Buffer.from(sealed, 'base64');
  if (all.length < IV + TAG) return undefined;
  const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, IV), {
    authTagLength: TAG,
  });
  decipher.setAAD(Buffer.from(place));
  decipher.setAuthTag(all.subarray(-TAG));
  try {
    return Buffer.concat([decipher.update(all.subarray(IV, -TAG)), decipher.final()]);
  } catch {
    return undefined;
  }
}
