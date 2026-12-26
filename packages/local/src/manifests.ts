import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ManifestStore, Written } from '@matcha/core';
import { types } from '@matcha/manifest';
import { MatchaError } from '@matcha/protocol';

/** So that an editor finds "matcha", and says what is wrong before Matcha does. */
const TSCONFIG = `${JSON.stringify(
  {
    compilerOptions: { target: 'esnext', module: 'esnext', strict: true, noEmit: true, types: [] },
    include: ['*.ts'],
  },
  null,
  2,
)}\n`;

/** Manifests as files that people can open: linkedin.com.ts, and one for each other site. */
export class FolderManifests implements ManifestStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  /** Read again each time, because people change them whenever they like. */
  async all(_tenant: string): Promise<Written[]> {
    const names = await readdir(this.#folder).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const files = names.filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts')).sort();
    return Promise.all(
      files.map(async (name) => {
        const place = join(this.#folder, name);
        const site = name.slice(0, -'.ts'.length).toLowerCase();
        return { site, code: await readFile(place, 'utf8'), place };
      }),
    );
  }

  async write(_tenant: string, site: string, code: string): Promise<void> {
    // It comes from a manifest, so it must not be able to point anywhere else.
    if (!/^[a-z0-9-][a-z0-9.-]*(:\d+)?$/.test(site)) {
      throw new MatchaError('BAD_INPUT', `${site} is not the name of a site.`);
    }
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
    await this.#put('matcha.d.ts', types);
    await this.#put('tsconfig.json', TSCONFIG);
    await this.#put(`${site}.ts`, code);
  }

  /** All of it or nothing: a half one would be a mistake, and then its site is closed. */
  async #put(name: string, text: string): Promise<void> {
    const path = join(this.#folder, name);
    await writeFile(`${path}.new`, text, { mode: 0o600 });
    await rename(`${path}.new`, path);
  }
}
