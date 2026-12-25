import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SheetSource } from '@matcha/core';
import { MatchaError, siteOf } from '@matcha/protocol';
import { parseSheet, type Sheet } from '@matcha/shortcuts';

/** Reads cheat sheets from folders. Earlier folders win. */
export class FolderSheets implements SheetSource {
  readonly #folders: string[];

  constructor(folders: string[]) {
    this.#folders = folders;
  }

  async find(host: string): Promise<{ own?: Sheet; shared?: Sheet }> {
    if (!/^[a-z0-9.-]+(:\d+)?$/.test(host) || host.startsWith('.')) return {};
    const site = siteOf(host);
    const [own, shared] = await Promise.all([
      this.#first(site, `${host}.yaml`, host),
      this.#first(site, '_shared.yaml', site),
    ]);
    return { ...(own && { own }), ...(shared && { shared }) };
  }

  async #first(site: string, file: string, expected: string): Promise<Sheet | undefined> {
    for (const folder of this.#folders) {
      const path = join(folder, site, file);
      const text = await readFile(path, 'utf8').catch(() => undefined);
      if (text === undefined) continue;
      const sheet = parseSheet(text, path);
      if (sheet.site !== expected) {
        throw new MatchaError('BAD_INPUT', `${path} is for ${sheet.site}, not ${expected}.`);
      }
      return sheet;
    }
    return undefined;
  }
}
