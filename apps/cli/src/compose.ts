import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromiumHost } from '@matcha/browser';
import { Matcha } from '@matcha/core';
import { LocalCourier } from '@matcha/courier';
import { FileKeys, FileTimeline, FolderEnvironments, FolderSheets } from '@matcha/local';
import { codeHolder, newCode, SealedVault, SqliteStore } from '@matcha/vault';

const builtInSheets = resolve(import.meta.dirname, '../../../sheets');

export const keysIn = (home: string) => new FileKeys(join(home, 'keys.json'));

/** The vault is in one file, and what opens it for agents is in another. */
export async function vaultIn(home: string): Promise<SealedVault> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const code = process.env.MATCHA_VAULT_KEY ?? (await codeIn(join(home, 'vault.key')));
  return new SealedVault({
    store: new SqliteStore(join(home, 'vault.db')),
    always: codeHolder('machine', code),
    secretKey: async () => code,
  });
}

/**
 * The one place where parts are plugged together.
 * Building your own Matcha? Write your own version of this function.
 */
export async function compose(
  home: string,
  linkFor: (path: string) => string,
): Promise<{ matcha: Matcha; courier: LocalCourier }> {
  const environments = new FolderEnvironments(join(home, 'environments'));
  const vault = await vaultIn(home);
  const timeline = new FileTimeline(join(home, 'log.jsonl'));
  const allowPrivate = process.env.MATCHA_ALLOW_PRIVATE_NETWORK === '1';
  const courier = new LocalCourier({
    secrets: ({ tenant, env }) => vault.granted(tenant, env),
    used: (program, secret, host) =>
      void timeline.add({
        ...{ ...program, at: new Date().toISOString() },
        ...{ call: 'program used', target: `${secret} on ${host}`, result: 'ok', ms: 0 },
      }),
    allowPrivate,
  });
  const matcha = new Matcha({
    environments,
    vault,
    desk: vault,
    runners: chromiumHost({
      folder: ({ id }) => environments.folder(id),
      executablePath: process.env.MATCHA_CHROMIUM,
      allowPrivateNetwork: allowPrivate,
      unsafeNoSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX === '1',
    }),
    sheets: new FolderSheets([join(home, 'sheets'), builtInSheets]),
    timeline,
    courier,
    linkFor,
  });
  return { matcha, courier };
}

/** Made once and kept beside the vault, so Matcha can restart with nobody around. */
async function codeIn(path: string): Promise<string> {
  await writeFile(path, newCode(), { flag: 'wx', mode: 0o600 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  return readFile(path, 'utf8');
}
