import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromiumHost } from '@matcha/browser';
import { Matcha } from '@matcha/core';
import { LocalCourier } from '@matcha/courier';
import {
  FileKeys,
  FilePerson,
  FileTimeline,
  FolderEnvironments,
  FolderSheets,
} from '@matcha/local';
import { FileVault } from '@matcha/vault';

const builtInSheets = resolve(import.meta.dirname, '../../../sheets');

export const keysIn = (home: string) => new FileKeys(join(home, 'keys.json'));
export const personIn = (home: string) => new FilePerson(join(home, 'person.json'));

/**
 * The one place where parts are plugged together.
 * Building your own Matcha? Write your own version of this function.
 */
export async function compose(
  home: string,
  linkFor: (token: string) => string,
): Promise<{ matcha: Matcha; courier: LocalCourier }> {
  const environments = new FolderEnvironments(join(home, 'environments'));
  const vault = new FileVault({
    path: join(home, 'vault.json'),
    passphrase: process.env.MATCHA_PASSPHRASE ?? (await vaultKey(join(home, 'vault.key'))),
  });
  await vault.check();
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
    runners: chromiumHost({
      folder: ({ id }) => environments.folder(id),
      executablePath: process.env.MATCHA_CHROMIUM,
      allowPrivateNetwork: allowPrivate,
      unsafeNoSandbox: process.env.MATCHA_UNSAFE_NO_SANDBOX === '1',
    }),
    sheets: new FolderSheets([join(home, 'sheets'), builtInSheets]),
    timeline,
    people: personIn(home),
    courier,
    linkFor,
  });
  return { matcha, courier };
}

/** Made once and kept beside the vault, so Matcha can restart with nobody around. */
async function vaultKey(path: string): Promise<string> {
  await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 });
  const made = randomBytes(32).toString('base64url');
  await writeFile(path, made, { flag: 'wx', mode: 0o600 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  return readFile(path, 'utf8');
}
