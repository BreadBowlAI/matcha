import { type Passkey, type Place, type Secret, SHORTEST_SECRET } from '@matcha/core';
import { checkSites, MatchaError, staysOn, type VaultItem, vaultItem } from '@matcha/protocol';
import { newId } from './format.ts';

const MOST_PAST = 10;

/** What an item becomes when an environment puts something in it. Only a person may `replace`. */
export function putIn(
  old: VaultItem | undefined,
  environment: Place,
  secret: Secret,
  replace: boolean,
): VaultItem {
  const sites = checkSites(secret.sites);
  if (old && !replace) refuseChanges(old, secret);
  // A tricked agent could ask for "the setup key" on a site of its own, under the name of a login
  // that is there already. The password must not come along. Nor may it turn into a key, because an
  // agent can put those in more places.
  const isSame = old && old.kind === secret.kind && staysOn(old.sites, sites);
  const kept = isSame ? old : undefined;
  const passkeys = merge(kept?.passkeys, secret.passkeys);
  const tags = [...(old?.tags ?? []), ...(secret.tags ?? [])];
  return finish(old, {
    ...kept,
    ...given({ ...secret, sites: old && !replace ? old.sites : sites }),
    ...(passkeys.length > 0 && { passkeys }),
    tags,
    environments: old?.environments ?? [environment.id],
  });
}

/** Fills in what a vault keeps by itself, and checks the rest. */
export function finish(
  old: VaultItem | undefined,
  item: Omit<VaultItem, 'id' | 'past' | 'made_at' | 'changed_at'>,
): VaultItem {
  const now = new Date().toISOString();
  const before = old?.value && old.value !== item.value ? [{ value: old.value, until: now }] : [];
  if (item.value !== undefined && item.value.length < SHORTEST_SECRET) {
    throw new MatchaError(
      'BAD_INPUT',
      `${item.name}: ${SHORTEST_SECRET} letters at least. Shorter ones can't be hidden safely.`,
    );
  }
  const parsed = vaultItem.safeParse(
    given({
      ...item,
      tags: tidyTags(item.tags),
      id: old?.id ?? newId(),
      past: [...before, ...(old?.past ?? [])].slice(0, MOST_PAST),
      made_at: old?.made_at ?? now,
      changed_at: now,
    }),
  );
  if (parsed.success) return parsed.data;
  throw new MatchaError('BAD_INPUT', parsed.error.issues.map(({ message }) => message).join(' '));
}

/** An agent may add what was missing. What is there already takes a person to change. */
function refuseChanges(old: VaultItem, secret: Secret): void {
  const { value, code, username } = secret;
  const elsewhere = !staysOn(old.sites, secret.sites);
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

/** Each one once, in the order of the alphabet. */
export function tidyTags(tags: string[] = []): string[] | undefined {
  return tags.length > 0 ? [...new Set(tags)].sort() : undefined;
}

/** Without what was left open, so it can't wipe out what is there. */
const given = <T extends object>(object: T) =>
  Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined)) as T;
