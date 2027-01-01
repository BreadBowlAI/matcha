import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { type ChromiumOptions, ChromiumRoom, chromiumHost, OwnChromium } from '@matcha/browser';
import { Matcha, type Room, type RunnerHost } from '@matcha/core';
import { LocalCourier } from '@matcha/courier';
import {
  FileKeys,
  FileTimeline,
  FolderEnvironments,
  FolderManifests,
  FolderMaps,
} from '@matcha/local';
import { MatchaError } from '@matcha/protocol';
import { codeHolder, isCode, newCode, SealedVault, SqliteStore } from '@matcha/vault';

/** They are beside the installed Matcha, and at the top of this repo. */
const builtInMaps = ['../maps', '../../../maps']
  .map((path) => resolve(import.meta.dirname, path))
  .filter((path) => existsSync(path));

export const keysIn = (home: string) => new FileKeys(join(home, 'keys.json'));

/** The vault is in one file, and what opens it for agents is in another. */
export async function vaultIn(home: string): Promise<SealedVault> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const code = process.env.MATCHA_VAULT_KEY ?? (await codeIn(join(home, 'vault.key')));
  // An empty one works just as well as a lock, and then anyone can open it.
  if (!isCode(code)) {
    const where =
      process.env.MATCHA_VAULT_KEY === undefined ? join(home, 'vault.key') : 'MATCHA_VAULT_KEY';
    throw new MatchaError(
      'BAD_INPUT',
      `${where} does not hold the key of a vault. That is 32 letters and numbers, like the ones Matcha writes in vault.key.`,
    );
  }
  return new SealedVault({
    store: new SqliteStore(join(home, 'vault.db')),
    always: codeHolder('machine', code),
    secretKey: async () => code,
  });
}

/** The browsers of this machine, the way its settings say. */
export function browsers(folder: ChromiumOptions['folder']): {
  runners: RunnerHost;
  room: Room;
  /** What still has to come before the first one can start. */
  chromium: OwnChromium | undefined;
} {
  const { MATCHA_CHROMIUM, MATCHA_ALLOW_PRIVATE_NETWORK, MATCHA_UNSAFE_NO_SANDBOX } = process.env;
  const own = MATCHA_CHROMIUM ? undefined : new OwnChromium();
  const runners = chromiumHost({
    ...{ folder, own },
    executablePath: MATCHA_CHROMIUM,
    allowPrivateNetwork: MATCHA_ALLOW_PRIVATE_NETWORK === '1',
    unsafeNoSandbox: MATCHA_UNSAFE_NO_SANDBOX === '1',
  });
  const room = new ChromiumRoom({
    executablePath: async () => MATCHA_CHROMIUM || (await own?.path()) || '',
    unsafeNoSandbox: MATCHA_UNSAFE_NO_SANDBOX === '1',
  });
  return { runners, room, chromium: own?.isHere ? undefined : own };
}

/**
 * The one place where parts are plugged together.
 * Building your own Matcha? Write your own version of this function.
 */
export async function compose(
  home: string,
  linkFor: (path: string) => string,
): Promise<{ matcha: Matcha; courier: LocalCourier; chromium: OwnChromium | undefined }> {
  const environments = new FolderEnvironments(join(home, 'environments'));
  const vault = await vaultIn(home);
  const timeline = new FileTimeline(join(home, 'log.jsonl'));
  const allowPrivate = process.env.MATCHA_ALLOW_PRIVATE_NETWORK === '1';
  const keys = keysIn(home);
  const courier = new LocalCourier({
    // Asked for each connection, because a key can be taken back, and a vault can be locked.
    secrets: async (program) => {
      if (!program.is_local && !(await keys.allows(program.key, program.env))) {
        throw new MatchaError('NOT_ALLOWED', 'The key of this agent was taken back.');
      }
      return matcha.secretsFor(program);
    },
    used: ({ tenant, agent, env }, secret, host) =>
      void timeline.add({
        ...{ tenant, agent, env, at: new Date().toISOString() },
        ...{ call: 'program used', target: `${secret} on ${host}`, result: 'ok', ms: 0 },
      }),
    allowPrivate,
  });
  const { runners, room, chromium } = browsers(({ id }) => environments.folder(id));
  const matcha: Matcha = new Matcha({
    environments,
    vault,
    desk: vault,
    runners,
    maps: new FolderMaps(join(home, 'maps'), builtInMaps),
    manifests: new FolderManifests(join(home, 'manifests')),
    timeline,
    courier,
    room,
    linkFor,
  });
  return { matcha, courier, chromium };
}

/** Made once and kept beside the vault, so Matcha can restart with nobody around. */
async function codeIn(path: string): Promise<string> {
  await writeFile(path, newCode(), { flag: 'wx', mode: 0o600 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  return readFile(path, 'utf8');
}
