import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join as inFolder } from 'node:path';
import { join, parseMap, type SiteMap } from '@matcha/blanks';
import type { SiteMaps } from '@matcha/core';
import { MatchaError, siteOf } from '@matcha/protocol';

/** What is known about sites: one file per host. What was learned here wins over what came along. */
export class FolderMaps implements SiteMaps {
  readonly #own: string;
  readonly #others: string[];
  #last: Promise<unknown> = Promise.resolve();

  constructor(own: string, others: string[] = []) {
    this.#own = own;
    this.#others = others;
  }

  async find(_tenant: string, host: string): Promise<SiteMap | undefined> {
    const maps = await Promise.all([this.#own, ...this.#others].map((one) => read(one, host)));
    const found = maps.filter((map) => map !== undefined);
    return found.length > 0 ? found.reduce(join) : undefined;
  }

  change(_tenant: string, host: string, change: Parameters<SiteMaps['change']>[2]): Promise<void> {
    const work = this.#last.then(async () => {
      const path = pathOf(this.#own, host);
      if (!path) throw new MatchaError('BAD_INPUT', `${host} is not the name of a site.`);
      const map = change(await read(this.#own, host));
      if (!map) return;
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(`${path}.new`, `${JSON.stringify(map)}\n`, { mode: 0o600 });
      await rename(`${path}.new`, path);
    });
    this.#last = work.catch(() => {});
    return work;
  }
}

/** Hosts come from pages and commands, so they must not be able to point anywhere else. */
const pathOf = (folder: string, host: string) =>
  /^[a-z0-9.-]+(:\d+)?$/.test(host) && !host.startsWith('.')
    ? inFolder(folder, siteOf(host), `${host}.json`)
    : undefined;

async function read(folder: string, host: string): Promise<SiteMap | undefined> {
  const path = pathOf(folder, host);
  const text = path && (await readFile(path, 'utf8').catch(() => undefined));
  if (!path || text === undefined) return undefined;
  const map = parseMap(text, path);
  if (map.site === host) return map;
  throw new MatchaError('INTERNAL', `${path} is for ${map.site}, not ${host}.`);
}
