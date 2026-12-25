import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromiumHost } from '@matcha/browser';
import { Matcha } from '@matcha/core';
import { FileKeys, FileTimeline, FolderEnvironments, FolderSheets } from '@matcha/local';
import { FileVault } from '@matcha/vault';

export interface Settings {
  /** Everything Matcha keeps. Treat this folder like a password. */
  home: string;
  chromium?: string | undefined;
  allowPrivateNetwork: boolean;
  unsafeNoSandbox: boolean;
}

export function settingsFrom(env: NodeJS.ProcessEnv): Settings {
  return {
    home: resolve(env.MATCHA_HOME ?? join(homedir(), '.matcha')),
    chromium: env.MATCHA_CHROMIUM,
    allowPrivateNetwork: env.MATCHA_ALLOW_PRIVATE_NETWORK === '1',
    unsafeNoSandbox: env.MATCHA_UNSAFE_NO_SANDBOX === '1',
  };
}

const builtInSheets = resolve(import.meta.dirname, '../../../sheets');

/** What the owner's commands need: just the files. */
export function files({ home }: Settings) {
  return {
    environments: new FolderEnvironments(join(home, 'environments')),
    keys: new FileKeys(join(home, 'keys.json')),
    vault: (passphrase: string) => new FileVault({ path: join(home, 'vault.json'), passphrase }),
  };
}

/**
 * The one place where parts are plugged together.
 * Building your own Matcha? Write your own version of this function.
 */
export function compose(
  settings: Settings,
  passphrase: string,
  options: { window?: boolean } = {},
) {
  const { environments, keys, vault: openVault } = files(settings);
  const vault = openVault(passphrase);
  const matcha = new Matcha({
    environments,
    vault,
    runners: chromiumHost({
      folder: ({ id }) => environments.folder(id),
      executablePath: settings.chromium,
      allowPrivateNetwork: settings.allowPrivateNetwork,
      unsafeNoSandbox: settings.unsafeNoSandbox,
      window: options.window,
      // A person may close the window at any moment, so save often.
      ...(options.window && { saveEveryMs: 1_000 }),
    }),
    sheets: new FolderSheets([join(settings.home, 'sheets'), builtInSheets]),
    timeline: new FileTimeline(join(settings.home, 'timeline.jsonl')),
  });
  return { matcha, keys, vault };
}
