import {
  inWords,
  isItsOwn,
  lostIn,
  type Manifest,
  readManifest,
  type Shortcut,
  siteCalled,
  withShortcut,
  writeManifest,
} from '@matcha/manifest';
import { MatchaError, type OutputOf, siteOf, type Thing } from '@matcha/protocol';
import { type Ruling, type Unreadable, unreadable } from './censor.ts';
import type { ManifestStore, Written } from './ports.ts';
import { helpOf, type ShortcutOf } from './shortcuts.ts';
import { usageOfSignIn, usageOfWay, type Ways } from './signing.ts';

type Info = OutputOf<'manifest'>['manifests'][number];

/**
 * What people want hidden on sites, and shortcuts for what agents do there. An agent may hide more, and
 * only a person may hide less.
 */
export class Manifests {
  readonly #store: ManifestStore;
  /** They are read for each command, and hardly ever change. */
  readonly #read = new Map<string, Manifest | Unreadable>();
  readonly #changes = new Map<string, Promise<unknown>>();

  constructor(store: ManifestStore) {
    this.#store = store;
  }

  /** One after the other, because each has to add to what the one before it wrote. */
  #inTurn<T>(tenant: string, change: () => Promise<T>): Promise<T> {
    const done = (this.#changes.get(tenant) ?? Promise.resolve()).then(change);
    this.#changes.set(
      tenant,
      done.catch(() => {}),
    );
    return done;
  }

  /** What to hide. */
  async rulings(tenant: string): Promise<Ruling[]> {
    const all = await this.#store.all(tenant);
    for (const key of this.#read.keys()) if (this.#read.size > all.length) this.#read.delete(key);
    return all.map((one) => {
      const manifest = this.#manifestOf(one);
      if ('problem' in manifest) return manifest;
      const { site, everywhere, pages } = manifest;
      return { site, everywhere, pages };
    });
  }

  /** The shortcuts for a page. */
  async shortcuts(tenant: string, address: string): Promise<ShortcutOf[]> {
    const all = await this.#at(tenant, address);
    return all.flatMap(({ site, shortcuts }) => shortcuts.map((one) => ({ ...one, site })));
  }

  /** How to sign in here, or to make an account. */
  async ways(
    tenant: string,
    address: string,
    what: 'signIn' | 'signUp',
  ): Promise<Ways | undefined> {
    const found = (await this.#at(tenant, address)).find((one) => one[what].length > 0);
    return found && { site: found.site, ways: found[what] };
  }

  /** What was written about a page. What is for a part of a site comes before what is for all of it. */
  async #at(tenant: string, address: string): Promise<Manifest[]> {
    const all = (await this.#store.all(tenant)).filter(({ site }) => isItsOwn(site, address));
    all.sort((a, b) => b.site.length - a.site.length);
    return all.map((one) => {
      const manifest = this.#manifestOf(one);
      if ('problem' in manifest) throw unreadable(manifest);
      return manifest;
    });
  }

  #manifestOf({ site, code }: Written): Manifest | Unreadable {
    const key = `${site}\n${code}`;
    const manifest = this.#read.get(key) ?? manifestFrom(site, code);
    this.#read.set(key, manifest);
    return manifest;
  }

  /** All of them, or the ones for this site, with their code. */
  async list(tenant: string, name?: string): Promise<Info[]> {
    const all = await this.#store.all(tenant);
    if (name === undefined) return all.map((one) => this.#infoOf(one));
    const site = siteCalled(name);
    const isFor = (one: string) => site === one || site.endsWith(`.${one}`);
    return all
      .filter((one) => isFor(one.site))
      .map((one) => ({ ...this.#infoOf(one), code: one.code }));
  }

  #infoOf(one: Written): Info {
    const { site, place } = one;
    const manifest = this.#manifestOf(one);
    const isRead = !('problem' in manifest);
    const accounts = isRead ? accountsIn(manifest) : [];
    return {
      site,
      hides: isRead ? inWords(manifest) : [],
      shortcuts: isRead ? manifest.shortcuts.map(helpOf) : [],
      ...(accounts.length > 0 && { accounts }),
      ...(!isRead && { problem: manifest.problem }),
      ...(place !== undefined && { place }),
    };
  }

  /** Hides these everywhere on a site. */
  censor(tenant: string, name: string, things: Thing[]): Promise<Info> {
    return this.#inTurn(tenant, () => this.#censor(tenant, name, things));
  }

  async #censor(tenant: string, name: string, things: Thing[]): Promise<Info> {
    const site = siteCalled(name);
    const old = await this.#find(tenant, site);
    const known = old && this.#mustRead(old);
    const isThere = ({ hide, linksTo }: { hide: Thing; linksTo?: string }) =>
      linksTo === undefined && things.includes(hide);
    const there = known?.everywhere.filter(isThere).map(({ hide }) => hide) ?? [];
    const more = [...new Set(things)].filter((thing) => !there.includes(thing));
    if (more.length > 0) {
      const { everywhere, ...rest } = known ?? empty;
      // Someone gave this one its shape, and may have written in it why.
      if (known && old && writeManifest(known).trim() !== old.code.trim()) {
        const words = more.map((thing) => `${thing}.hide()`).join(', ');
        throw new MatchaError(
          'BAD_INPUT',
          `The manifest of ${site} was written by hand, so Matcha does not change it. Put ${words} in its "everywhere", and give all of it to: matcha manifest set -`,
          { next: `manifest ${site}` },
        );
      }
      const hides = [...everywhere, ...more.map((hide) => ({ hide }))];
      await this.#store.write(tenant, site, writeManifest({ ...rest, site, everywhere: hides }));
    }
    return this.#infoFor(tenant, site);
  }

  /** Where a shortcut for this address goes: the manifest that is there, or a new one. */
  async siteFor(tenant: string, address: string, asks: string[]): Promise<string> {
    const [known] = await this.#at(tenant, address);
    const { host } = new URL(address);
    const all = [known?.site, siteCalled(host), siteOf(host)].filter((one) => one !== undefined);
    // An API can be beside the page: api.example.com, for app.example.com.
    return all.find((site) => asks.every((one) => isItsOwn(site, one))) ?? siteCalled(host);
  }

  /** The shortcut with this name, when there is one. */
  async shortcutCalled(tenant: string, site: string, name: string): Promise<Shortcut | undefined> {
    const old = await this.#find(tenant, site);
    return old && this.#mustRead(old).shortcuts.find((one) => one.name === name);
  }

  /** Puts one shortcut in, and leaves the rest as it is. */
  keep(tenant: string, site: string, shortcut: Shortcut): Promise<void> {
    return this.#inTurn(tenant, async () => {
      const old = await this.#find(tenant, site);
      const code = old
        ? withShortcut(old.code, this.#mustRead(old), shortcut)
        : writeManifest({ ...empty, site, shortcuts: [shortcut] });
      await this.#store.write(tenant, readManifest(code).site, code);
    });
  }

  /** A whole new one. It has to hide at least as much as the one before. */
  set(tenant: string, code: string): Promise<Info> {
    return this.#inTurn(tenant, () => this.#set(tenant, code));
  }

  async #set(tenant: string, code: string): Promise<Info> {
    const next = readManifest(code);
    const { site } = next;
    const old = await this.#find(tenant, site);
    const known = old && this.#mustRead(old);
    const lost = known ? lostIn(known, next) : [];
    if (lost.length > 0) {
      throw new MatchaError(
        'NEEDS_PERSON',
        `This would show again what is hidden on ${site} now: ${lost.join(', ')}. Only a person decides that. ${undoing(old)}`,
        { next: `manifest ${site}` },
      );
    }
    await this.#store.write(tenant, site, code);
    const names = next.shortcuts.map(({ name }) => name);
    const gone = known?.shortcuts.map(({ name }) => name).filter((name) => !names.includes(name));
    return { ...(await this.#infoFor(tenant, site)), ...(gone?.length && { gone }) };
  }

  async #find(tenant: string, site: string): Promise<Written | undefined> {
    return (await this.#store.all(tenant)).find((one) => one.site === site);
  }

  async #infoFor(tenant: string, site: string): Promise<Info> {
    const found = await this.#find(tenant, site);
    if (!found) throw new MatchaError('INTERNAL', `The manifest of ${site} was not kept.`);
    return this.#infoOf(found);
  }

  #mustRead(one: Written): Manifest {
    const manifest = this.#manifestOf(one);
    if (!('problem' in manifest)) return manifest;
    throw new MatchaError(
      'NEEDS_PERSON',
      `The manifest of ${one.site} has a mistake, so nobody can tell what it hides. A person can repair it ${whereOf(one)}. ${manifest.problem}`,
      { next: `manifest ${one.site}` },
    );
  }
}

const empty = { everywhere: [], pages: [], signIn: [], signUp: [], shortcuts: [] };

/** The commands for signing in and up that it has steps for. */
const accountsIn = ({ site, signIn, signUp }: Manifest) => [
  ...signIn.map((way) => ({ ...helpOf(way), usage: usageOfSignIn(`<login for ${site}>`, way) })),
  ...signUp.map((way) => ({
    ...helpOf(way),
    usage: `sign-up <new login> ${usageOfWay(site, way)}`,
  })),
];

const undoing = (one: Written | undefined) =>
  one?.place
    ? `They take it out of ${one.place}, or delete that file. It counts from the next command on.`
    : 'They can change it by hand.';
const whereOf = (one: Written | undefined) => (one?.place ? `in ${one.place}` : 'by hand');

function manifestFrom(site: string, code: string): Manifest | Unreadable {
  try {
    const manifest = readManifest(code);
    if (manifest.site === site) return manifest;
    return { site, problem: `It says that it is for ${manifest.site}, but its name says ${site}.` };
  } catch (error) {
    if (error instanceof MatchaError) return { site, problem: error.message };
    throw error;
  }
}
