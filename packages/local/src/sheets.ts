import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SheetSource } from '@matcha/core';
import { MatchaError, siteOf } from '@matcha/protocol';
import { parseSheet, type Sheet, writeSheet } from '@matcha/shortcuts';

/** Cheat sheets in folders. Earlier folders win, and new sheets go in the first. */
export class FolderSheets implements SheetSource {
  readonly #folders: string[];

  constructor(folders: string[]) {
    this.#folders = folders;
  }

  async find(_tenant: string, host: string): Promise<{ own?: Sheet; shared?: Sheet }> {
    if (!/^[a-z0-9.-]+(:\d+)?$/.test(host) || host.startsWith('.')) return {};
    const site = siteOf(host);
    const [own, shared] = await Promise.all([
      this.#first(site, `${host}.yaml`, host),
      this.#first(site, '_shared.yaml', site),
    ]);
    return { ...(own && { own }), ...(shared && { shared }) };
  }

  async save(_tenant: string, sheet: Sheet): Promise<void> {
    const folder = join(this.#folders[0] ?? '', siteOf(sheet.site));
    const path = join(folder, `${sheet.site}.yaml`);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(`${path}.new`, writeSheet(sheet), { mode: 0o600 });
    await rename(`${path}.new`, path);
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
