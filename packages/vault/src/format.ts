import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  type ScryptOptions,
  scrypt,
} from 'node:crypto';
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

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const IV = 12;
const TAG = 16;
/** Items are filled up to a multiple of this, so a longer password doesn't show. */
const STEP = 256;
/** What one guess at a password costs: about a quarter of a second, and 128 MB. */
const COST: ScryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

/** The one key that every item is sealed with. It is never saved, except inside a lock. */
export const newVaultKey = (): Uint8Array => randomBytes(32);

/** 160 random bits that a person can write down: a secret key, or a recovery code. */
export function newCode(): string {
  const letters = Array.from(randomBytes(32), (byte) => LETTERS[byte % 32]).join('');
  return letters.replaceAll(/.{4}(?=.)/g, '$&-');
}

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

/** What opens a lock that Matcha makes itself. A cloud lock belongs to its key service. */
export type LockProof =
  | { kind: 'password'; password: string; secretKey: string }
  | { kind: 'recovery' | 'machine'; code: string };

export async function makeLock(key: Uint8Array, vault: string, proof: LockProof): Promise<Lock> {
  const { kind } = proof;
  if (kind !== 'password') {
    return { kind, sealed: seal(await lockKey(vault, proof), lockPlace(vault, kind), key) };
  }
  const salt = randomBytes(16).toString('base64');
  const made = await lockKey(vault, proof, salt);
  return { kind, salt, sealed: seal(made, lockPlace(vault, kind), key) };
}

/** The vault key. Undefined when the proof is wrong, or is for another lock. */
export async function openLock(
  lock: Lock,
  vault: string,
  proof: LockProof,
): Promise<Uint8Array | undefined> {
  if (lock.kind !== proof.kind) return undefined;
  const made = await lockKey(vault, proof, lock.kind === 'password' ? lock.salt : undefined);
  return open(made, lockPlace(vault, lock.kind), lock.sealed);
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
const lockPlace = (vault: string, kind: Lock['kind']) => `matcha-vault:1:lock:${vault}:${kind}`;

async function lockKey(vault: string, proof: LockProof, salt = ''): Promise<Uint8Array> {
  const place = lockPlace(vault, proof.kind);
  if (proof.kind !== 'password') return derive(plain(proof.code), '', place);
  const password = proof.password.normalize('NFKC');
  const stretched = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, Buffer.from(salt, 'base64'), 32, COST, (error, made) =>
      error ? reject(error) : resolve(made),
    );
  });
  return derive(stretched, plain(proof.secretKey), place);
}

const derive = (from: string | Buffer, salt: string, place: string) =>
  new Uint8Array(hkdfSync('sha256', from, salt, place, 32));

/** However someone typed it: small letters, spaces, no dashes. */
const plain = (code: string) => code.replaceAll(/[\s-]/g, '').toUpperCase();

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
