import {
  type ItemDraft,
  type Kept,
  type KeyHolder,
  type OpenDesk,
  type Place,
  type Proof,
  type Secret,
  secretInfo,
  type Vault,
  type VaultDesk,
  type VaultStore,
} from '@matcha/core';
import { checkSites, type Lock, MatchaError, secret, type VaultItem } from '@matcha/protocol';
import { makeLock, openLock, readHead } from './format.ts';
import { codeHolder, newCode, passwordHolder } from './holders.ts';
import { HEAD_ONLY, lockedAgain, OpenVault } from './open-vault.ts';
import { finish, putIn, tidyTags } from './put.ts';

const SHORTEST_PASSWORD = 10;
const PERSON = 'person';
const PAPER = 'paper';

export interface SealedVaultOptions {
  store: VaultStore;
  /** Opens the vault for agents with nobody around: a code on this machine, or a key service. */
  always: KeyHolder;
  /** What a password needs besides itself. Keep it anywhere but in the store. */
  secretKey: (tenant: string) => Promise<string>;
}

/** Everything of one tenant. The only-me vault is missing while it is locked. */
interface Both {
  agents: OpenVault;
  onlyMe?: OpenVault | undefined;
}

/**
 * Two vaults for each tenant. The one for agents always opens. The only-me one takes its person,
 * and it is itself a holder of the other one, so one password opens both.
 */
export class SealedVault implements Vault, VaultDesk {
  readonly #options: SealedVaultOptions;
  readonly #agents = new Map<string, Promise<OpenVault>>();
  /** Only while agents may use it. */
  readonly #onlyMe = new Map<string, OpenVault>();

  constructor(options: SealedVaultOptions) {
    this.#options = options;
  }

  async list(tenant: string): Promise<Kept[]> {
    return keptIn(await this.#now(tenant)).map(({ id: _, ...kept }) => kept);
  }

  async granted(tenant: string, { id, only_me }: Place): Promise<Secret[]> {
    const { agents, onlyMe } = await this.#now(tenant);
    return itemsOf(only_me ? { agents, onlyMe } : { agents })
      .filter(({ environments }) => environments.includes(id))
      .map(secretOf);
  }

  async everything(tenant: string): Promise<Secret[]> {
    const items = itemsOf(await this.#now(tenant));
    return items.flatMap((item) => [
      secretOf(item),
      ...item.past.map(({ value }) => ({
        ...{ name: item.name, kind: item.kind, sites: item.sites, value },
      })),
    ]);
  }

  async put(tenant: string, environment: Place, secret: Secret): Promise<void> {
    await put(await this.#now(tenant), environment, secret, false);
  }

  async share(tenant: string, name: string, environment: string): Promise<void> {
    const { agents } = await this.#now(tenant);
    await agents.change((items) => {
      const found = items.find((item) => item.name === name);
      if (!found) {
        throw new MatchaError('NOT_FOUND', `There is no secret called ${name}.`, {
          next: 'secrets',
        });
      }
      const environments = [...new Set([...found.environments, environment])];
      return { put: [{ ...found, environments }] };
    });
  }

  async tag(tenant: string, place: Place, names: string[], tag: string, isOn: boolean) {
    const { agents, onlyMe } = await this.#now(tenant);
    for (const vault of place.only_me ? [agents, onlyMe] : [agents]) {
      await vault?.change((items) => ({
        put: items
          .filter(
            ({ name, environments }) => names.includes(name) && environments.includes(place.id),
          )
          .filter(({ tags = [] }) => tags.includes(tag) !== isOn)
          .map(({ tags = [], ...item }) => {
            const left = tidyTags(isOn ? [...tags, tag] : tags.filter((one) => one !== tag));
            return { ...item, ...(left && { tags: left }) };
          }),
      }));
    }
  }

  /** What is locked now keeps the name. Its person sees that when they unlock it again. */
  async leave(tenant: string, environment: string): Promise<void> {
    const { agents, onlyMe } = await this.#now(tenant);
    for (const vault of [agents, onlyMe]) {
      await vault?.change((items) => ({
        put: items
          .filter(({ environments }) => environments.includes(environment))
          .map((item) => ({
            ...item,
            environments: item.environments.filter((id) => id !== environment),
          })),
      }));
    }
  }

  async onlyMe(tenant: string): Promise<'none' | 'locked' | 'open'> {
    const { onlyMe } = await this.#now(tenant);
    if (onlyMe) return 'open';
    // How many boxes there are is no secret, and an empty vault is nothing to ask for.
    const now = await this.#options.store.read(onlyMeOf(tenant));
    return now?.boxes.some(({ sealed }) => sealed) ? 'locked' : 'none';
  }

  async lock(tenant: string): Promise<void> {
    this.#onlyMe.delete(tenant);
  }

  async known(tenant: string): Promise<boolean> {
    return (await this.#options.store.read(onlyMeOf(tenant), HEAD_ONLY)) !== undefined;
  }

  async choose(tenant: string, password: string): Promise<{ recovery: string }> {
    // First, so that nobody ends up with half a vault.
    await this.#now(tenant);
    const recovery = newCode();
    const locks = await this.#locksFor(tenant, password, recovery);
    const made = await OpenVault.create(this.#options.store, onlyMeOf(tenant), locks);
    if (!made) throw new MatchaError('NOT_ALLOWED', 'There is a password already.');
    await this.#both(tenant, made);
    return { recovery };
  }

  async open(tenant: string, proof: Proof): Promise<OpenDesk | undefined> {
    const onlyMe = await this.#openOnlyMe(tenant, proof);
    if (!onlyMe) return undefined;
    const both = await this.#both(tenant, onlyMe);
    return new Desk(both, () => this.#onlyMe.set(tenant, onlyMe));
  }

  async setPassword(tenant: string, proof: Proof, password: string): Promise<boolean> {
    checkPassword(password);
    const onlyMe = await this.#openOnlyMe(tenant, proof);
    if (!onlyMe) return false;
    const mine = await makeLock(onlyMe.key, onlyMe.id, await this.#person(tenant, password));
    await onlyMe.setLocks(async (locks) => [
      ...locks.filter(({ holder }) => holder !== PERSON),
      mine,
    ]);
    // A new machine has no key yet to the vault for agents. This gives it one.
    await this.#both(tenant, onlyMe);
    return true;
  }

  async renew(tenant: string, password: string): Promise<{ recovery: string } | undefined> {
    const old = await this.#openOnlyMe(tenant, { password });
    if (!old) return undefined;
    const { agents } = await this.#both(tenant, old);
    const recovery = newCode();
    const onlyMe = await old.renew(await this.#locksFor(tenant, password, recovery));
    await agents.renew((key) =>
      Promise.all(this.#holders(onlyMe).map((holder) => makeLock(key, agents.id, holder))),
    );
    this.#agents.delete(tenant);
    this.#onlyMe.delete(tenant);
    return { recovery };
  }

  /** What agents have now. Someone else may have locked it, or made new keys. */
  async #now(tenant: string): Promise<Both> {
    let agents = await this.#openAgents(tenant);
    if (!(await agents.refresh())) {
      this.#agents.delete(tenant);
      agents = await this.#openAgents(tenant);
      await agents.refresh();
    }
    const onlyMe = this.#onlyMe.get(tenant);
    if (!onlyMe || (await onlyMe.refresh())) return { agents, onlyMe };
    this.#onlyMe.delete(tenant);
    return { agents };
  }

  /** Made the first time. After that, whoever always has a key opens it. */
  #openAgents(tenant: string): Promise<OpenVault> {
    const known = this.#agents.get(tenant);
    if (known) return known;
    const { store, always } = this.#options;
    const id = agentsOf(tenant);
    const opening = (async () => {
      const now = await store.read(id, HEAD_ONLY);
      const locks = async (key: Uint8Array) => [await makeLock(key, id, always)];
      const made = now ? undefined : await OpenVault.create(store, id, locks);
      if (made) return made;
      // Not there a moment ago, but someone else was faster.
      const head = readHead((now ?? (await store.read(id, HEAD_ONLY)))?.head);
      const key = await openLock(head, id, always);
      if (!key) {
        throw new MatchaError(
          'LOCKED',
          'This machine has no key to the vault. A person has to open it with their recovery code, under "I forgot it".',
          { next: 'vault' },
        );
      }
      return new OpenVault(store, id, key, head);
    })();
    this.#agents.set(tenant, opening);
    opening.catch(() => this.#agents.delete(tenant));
    return opening;
  }

  async #openOnlyMe(tenant: string, proof: Proof): Promise<OpenVault | undefined> {
    const id = onlyMeOf(tenant);
    const now = await this.#options.store.read(id, HEAD_ONLY);
    if (!now) return undefined;
    const head = readHead(now.head);
    const holder =
      'password' in proof
        ? await this.#person(tenant, proof.password)
        : codeHolder(PAPER, proof.recovery);
    const key = await openLock(head, id, holder);
    return key && new OpenVault(this.#options.store, id, key, head);
  }

  /** Both vaults, from the key of one. Also puts back a way in that got lost. */
  async #both(tenant: string, onlyMe: OpenVault): Promise<Both> {
    const { store } = this.#options;
    const id = agentsOf(tenant);
    const now = await store.read(id, HEAD_ONLY);
    if (!now) return { agents: await this.#openAgents(tenant), onlyMe };
    const head = readHead(now.head);
    const holders = this.#holders(onlyMe);
    const keys = await Promise.all(holders.map((holder) => openLock(head, id, holder)));
    const key = keys.find((one) => one !== undefined);
    if (!key) throw lockedAgain();
    const agents = new OpenVault(store, id, key, head);
    const missing = holders.filter((_, at) => !keys[at]);
    if (missing.length > 0) {
      const made = await Promise.all(missing.map((holder) => makeLock(key, id, holder)));
      const isNew = ({ holder }: Lock) => made.some((one) => one.holder === holder);
      await agents.setLocks(async (locks) => [...locks.filter((one) => !isNew(one)), ...made]);
      this.#agents.delete(tenant);
    }
    return { agents, onlyMe };
  }

  /** Whoever may open the vault for agents. */
  #holders(onlyMe: OpenVault): KeyHolder[] {
    return [this.#options.always, { name: 'only-me', key: async () => ({ key: onlyMe.key }) }];
  }

  async #locksFor(tenant: string, password: string, recovery: string) {
    checkPassword(password);
    const holders = [await this.#person(tenant, password), codeHolder(PAPER, recovery)];
    const id = onlyMeOf(tenant);
    return (key: Uint8Array) => Promise.all(holders.map((holder) => makeLock(key, id, holder)));
  }

  async #person(tenant: string, password: string): Promise<KeyHolder> {
    return passwordHolder(PERSON, password, await this.#options.secretKey(tenant));
  }
}

/** Both vaults, in front of the person they belong to. */
class Desk implements OpenDesk {
  readonly #both: Both & { onlyMe: OpenVault };
  readonly #letAgents: () => void;

  constructor(both: Both, letAgents: () => void) {
    if (!both.onlyMe) throw lockedAgain();
    this.#both = { ...both, onlyMe: both.onlyMe };
    this.#letAgents = letAgents;
  }

  async items() {
    return keptIn(await this.#now());
  }

  async item(id: string) {
    const { agents, onlyMe } = await this.#now();
    const mine = onlyMe.items.find((item) => item.id === id);
    const found = mine ?? agents.items.find((item) => item.id === id);
    return found && { ...found, only_me: mine !== undefined };
  }

  async put(environment: Place, secret: Secret): Promise<void> {
    await put(await this.#now(), environment, secret, true);
  }

  async save(drafts: ItemDraft[]): Promise<void> {
    const { agents, onlyMe } = await this.#now();
    const before = [...agents.items, ...onlyMe.items];
    const ids = new Set(drafts.map(({ id }) => id));
    const names = before.filter(({ id }) => !ids.has(id)).map(({ name }) => name);
    for (const { name } of drafts) {
      if (names.includes(name)) {
        throw new MatchaError('BAD_INPUT', `There is another one called ${name}.`);
      }
      names.push(name);
    }
    const made = drafts.map(({ id, only_me, code, ...draft }) => {
      const old = before.find((item) => item.id === id);
      if (id && !old) throw new MatchaError('NOT_FOUND', 'That one is gone.');
      const { passkeys, page } = old ?? {};
      const sites = checkSites(draft.sites);
      const codes = code === 'none' ? undefined : (code ?? old?.code);
      const item = finish(old, { ...draft, sites, code: codes, passkeys, page });
      return { item, home: only_me ? onlyMe : agents };
    });
    // Into its new vault before it leaves the old one, so it is never in neither.
    for (const vault of [agents, onlyMe]) {
      const put = made.filter(({ home }) => home === vault).map(({ item }) => item);
      await vault.change(() => ({ put }));
    }
    for (const vault of [agents, onlyMe]) {
      const moved = made.filter(({ home }) => home !== vault).map(({ item }) => item.id);
      await vault.change((items) => ({
        gone: moved.filter((id) => items.some((item) => item.id === id)),
      }));
    }
  }

  async remove(id: string): Promise<void> {
    const { agents, onlyMe } = await this.#now();
    for (const vault of [agents, onlyMe]) {
      await vault.change((items) => ({ gone: items.some((item) => item.id === id) ? [id] : [] }));
    }
  }

  async unlock(environment: string, ids: string[]): Promise<void> {
    const { onlyMe } = await this.#now();
    await onlyMe.change((items) => ({
      put: items
        .filter(({ id, environments }) => ids.includes(id) !== environments.includes(environment))
        .map((item) => ({
          ...item,
          environments: ids.includes(item.id)
            ? [...item.environments, environment]
            : item.environments.filter((other) => other !== environment),
        })),
    }));
    this.#letAgents();
  }

  async #now() {
    const { agents, onlyMe } = this.#both;
    const isOpen = await Promise.all([agents.refresh(), onlyMe.refresh()]);
    if (isOpen.includes(false)) throw lockedAgain();
    return this.#both;
  }
}

async function put(
  { agents, onlyMe }: Both,
  environment: Place,
  given: Secret,
  isPerson: boolean,
): Promise<void> {
  const isNamed = ({ name }: VaultItem) => name === given.name;
  const home = [onlyMe, agents].find((vault) => vault?.items.some(isNamed));
  const vault = home ?? (environment.only_me ? onlyMe : agents);
  if (!vault) throw lockedAgain();
  await vault.change((items) => {
    const old = items.find(isNamed);
    const isElsewhere = vault === onlyMe && !environment.only_me;
    if (old && (isElsewhere || !old.environments.includes(environment.id))) {
      throw new MatchaError(
        'NOT_ALLOWED',
        `There is a secret called ${old.name}, but it is not shared with ${environment.id}. Pick another name, or share that one.`,
        vault === agents ? { next: `secret share ${old.name} --env ${environment.id}` } : {},
      );
    }
    return { put: [putIn(old, environment, given, isPerson)] };
  });
}

function checkPassword(password: string): void {
  if (password.length >= SHORTEST_PASSWORD) return;
  throw new MatchaError(
    'BAD_INPUT',
    `Use ${SHORTEST_PASSWORD} letters or more. A few words are easy to remember.`,
  );
}

const agentsOf = (tenant: string) => `${tenant}-agents`;
const onlyMeOf = (tenant: string) => `${tenant}-only-me`;

const itemsOf = ({ agents, onlyMe }: Both) => [...(onlyMe?.items ?? []), ...agents.items];

const keptIn = ({ agents, onlyMe }: Both) =>
  [agents, onlyMe]
    .flatMap((vault) => (vault?.items ?? []).map((item) => ({ item, only_me: vault === onlyMe })))
    .map(({ item, only_me }) => ({
      ...secretInfo(secretOf(item)),
      ...{ id: item.id, environments: item.environments, only_me },
    }));

/** Without what only the vault and its person need to know. */
const secretOf = (item: VaultItem) =>
  Object.fromEntries(Object.entries(item).filter(([field]) => field in secret.shape)) as Secret;
