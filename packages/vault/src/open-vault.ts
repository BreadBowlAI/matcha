import type { VaultStore } from '@matcha/core';
import {
  type Lock,
  MatchaError,
  VAULT_FORMAT,
  type VaultHead,
  type VaultItem,
} from '@matcha/protocol';
import { newId, newVaultKey, openItem, readHead, sealItem } from './format.ts';

/** For when only the head is needed: no box is this new. */
export const HEAD_ONLY = Number.MAX_SAFE_INTEGER;

interface Change {
  put?: VaultItem[];
  /** Ids. */
  gone?: string[];
}

/** One vault, and the key that opens it. Keeps what it read, and asks the store what is newer. */
export class OpenVault {
  readonly id: string;
  readonly key: Uint8Array;
  readonly #store: VaultStore;
  readonly #keyName: string;
  #revision = 0;
  readonly #items = new Map<string, { revision: number; item: VaultItem | undefined }>();

  constructor(store: VaultStore, id: string, key: Uint8Array, head: Pick<VaultHead, 'key'>) {
    this.#store = store;
    this.id = id;
    this.key = key;
    this.#keyName = head.key;
  }

  /** The first write of a vault. Undefined when it is there already. */
  static async create(
    store: VaultStore,
    id: string,
    locksFor: (key: Uint8Array) => Promise<Lock[]>,
  ): Promise<OpenVault | undefined> {
    const { key, head } = await newHead(locksFor);
    if (!(await store.write(id, { after: 0, head }))) return undefined;
    return new OpenVault(store, id, key, head);
  }

  /** Oldest first. As they were at the last `refresh`. */
  get items(): VaultItem[] {
    return [...this.#items.values()]
      .flatMap(({ item }) => item ?? [])
      .sort((a, b) => a.made_at.localeCompare(b.made_at) || a.name.localeCompare(b.name));
  }

  /** Reads what is new. False when the vault got another key, so this one opens nothing any more. */
  async refresh(): Promise<boolean> {
    return (await this.#read()) !== undefined;
  }

  /** `work` runs again when someone else wrote first, so nobody's change gets lost. */
  async change(work: (items: VaultItem[]) => Change): Promise<void> {
    for (;;) {
      const now = await this.#read();
      if (!now) throw lockedAgain();
      const { put = [], gone = [] } = work(this.items);
      if (put.length + gone.length === 0) return;
      const after = this.#revision;
      const boxes = put.map((item) => {
        const { id, sealed } = sealItem(this.key, this.id, after + 1, item);
        return { id, sealed };
      });
      const all = [...boxes, ...gone.map((id) => ({ id }))];
      // What is new in an item is only for those who know this format.
      const head = now.format < VAULT_FORMAT ? newest(now) : undefined;
      if (await this.#store.write(this.id, { after, ...(head && { head }), boxes: all })) return;
    }
  }

  /** Other ways in, to the same vault with the same key. */
  async setLocks(work: (locks: Lock[]) => Promise<Lock[]>): Promise<void> {
    for (;;) {
      const head = await this.#read();
      if (!head) throw lockedAgain();
      const after = this.#revision;
      const locks = await work(head.locks);
      if (await this.#store.write(this.id, { after, head: newest({ ...head, locks }) })) return;
    }
  }

  /** A new key, new locks, and every item sealed again. Whoever has the old key can't read on. */
  async renew(locksFor: (key: Uint8Array) => Promise<Lock[]>): Promise<OpenVault> {
    const { key, head } = await newHead(locksFor);
    for (;;) {
      if (!(await this.refresh())) throw lockedAgain();
      const after = this.#revision;
      const boxes = this.items.map((item) => {
        const { id, sealed } = sealItem(key, this.id, after + 1, item);
        return { id, sealed };
      });
      if (await this.#store.write(this.id, { after, head, boxes })) {
        return new OpenVault(this.#store, this.id, key, head);
      }
    }
  }

  async #read(): Promise<VaultHead | undefined> {
    const since = this.#revision;
    const now = await this.#store.read(this.id, since);
    if (!now) return undefined;
    const head = readHead(now.head);
    if (head.key !== this.#keyName) return undefined;
    if (now.revision < since) {
      throw new MatchaError('NOT_ALLOWED', 'The vault was swapped for an older copy.');
    }
    for (const box of now.boxes) {
      if (box.revision <= (this.#items.get(box.id)?.revision ?? 0)) continue;
      const item = openItem(this.key, this.id, box);
      this.#items.set(box.id, { revision: box.revision, item });
    }
    this.#revision = Math.max(this.#revision, now.revision);
    return head;
  }
}

async function newHead(locksFor: (key: Uint8Array) => Promise<Lock[]>) {
  const key = newVaultKey();
  const head = newest({ key: newId(), locks: await locksFor(key) });
  return { key, head };
}

const newest = (head: Omit<VaultHead, 'format'>): VaultHead => ({ ...head, format: VAULT_FORMAT });

export const lockedAgain = () =>
  new MatchaError('LOCKED', 'The vault is locked again. Give your password once more.');
