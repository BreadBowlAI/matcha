#!/usr/bin/env node
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import type { Principal } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import { matchaServer } from '@matcha/server';
import { askHidden, askPassphrase } from './ask.ts';
import { compose, files, settingsFrom } from './compose.ts';

const help = `matcha: a browser for AI agents

  matcha env create <name>
  matcha env list
  matcha login <env> <address>          sign in by hand, in a real window

  matcha key create <agent> --env <name> [--env <name>] [--read-only]
  matcha key list
  matcha key remove <agent>

  matcha vault add <name> --env <name> --site <host> [--username <name>] [--kind api_key]
  matcha vault remove <name>

  matcha serve [--port 4319]

Files live in ~/.matcha, or in MATCHA_HOME.`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string', multiple: true },
    site: { type: 'string', multiple: true },
    username: { type: 'string' },
    kind: { type: 'string', default: 'login' },
    port: { type: 'string', default: '4319' },
    'read-only': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const settings = settingsFrom(process.env);
const owner: Principal = { tenant: 'local', agent: 'owner', environments: 'all', may: 'act' };

function need(value: string | undefined, what: string): string {
  if (!value) throw new MatchaError('BAD_INPUT', `${what} is missing. Try: matcha --help`);
  return value;
}

async function needEnvironments(names: string[] | undefined): Promise<string[]> {
  need(names?.[0], '--env');
  const known = new Set((await files(settings).environments.list('local')).map(({ id }) => id));
  const unknown = names?.find((name) => !known.has(name));
  if (unknown) throw new MatchaError('NOT_FOUND', `There is no environment called ${unknown}.`);
  return names ?? [];
}

/** Ctrl+C, or the system asking us to stop: finish properly first. */
function whenStopped(finish: () => Promise<void>): void {
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      console.log('Saving and closing.');
      void finish().finally(() => process.exit(0));
    });
  }
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
  async 'env create'([name]) {
    const id = need(name, 'The name');
    await files(settings).environments.create({ tenant: 'local', id, settings: {} });
    console.log(`Created ${id}.`);
  },

  async 'env list'() {
    for (const { id } of await files(settings).environments.list('local')) console.log(id);
  },

  async 'key create'([agent]) {
    const key = await files(settings).keys.create({
      agent: need(agent, 'The agent name'),
      environments: await needEnvironments(values.env),
      may: values['read-only'] ? 'read' : 'act',
    });
    console.error('Copy this key now. It will not be shown again.');
    console.log(key);
  },

  async 'key list'() {
    for (const { agent, environments, may } of await files(settings).keys.list()) {
      console.log(`${agent}\t${may}\t${[environments].flat().join(', ')}`);
    }
  },

  async 'key remove'([agent]) {
    await files(settings).keys.remove(need(agent, 'The agent name'));
    console.log('Removed.');
  },

  async 'vault add'([name]) {
    const secretName = need(name, 'The name');
    need(values.site?.[0], '--site');
    const environments = await needEnvironments(values.env);
    const vault = files(settings).vault(await askPassphrase());
    await vault.check();
    // Never taken from the command itself: that would end up in the shell's history.
    const value = await askHidden('Secret value: ');
    await vault.put({
      tenant: 'local',
      name: secretName,
      kind: values.kind === 'api_key' ? 'api_key' : 'login',
      environments,
      sites: values.site ?? [],
      username: values.username,
      value,
    });
    console.log(`Saved ${secretName}.`);
  },

  async 'vault remove'([name]) {
    const vault = files(settings).vault(await askPassphrase());
    await vault.remove('local', need(name, 'The name'));
    console.log('Removed.');
  },

  async login([env, address]) {
    const id = need(env, 'The environment');
    const url = need(address, 'The address');
    const { matcha, vault } = compose(settings, await askPassphrase(), { window: true });
    await vault.check();
    whenStopped(() => matcha.close());
    try {
      await matcha.call(owner, 'env.open', { env: id });
      const { tab } = await matcha.call(owner, 'tab.open', { env: id, url });
      console.log('Sign in, then close the tab. Matcha will save the login.');
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const open = await matcha.call(owner, 'tab.list', { env: id }).catch(() => ({ tabs: [] }));
        if (!open.tabs.some((item) => item.tab === tab)) break;
      }
    } finally {
      await matcha.close();
    }
    console.log('Saved.');
  },

  async serve() {
    const port = Number(values.port);
    const { matcha, keys, vault } = compose(settings, await askPassphrase());
    await vault.check();
    if (settings.unsafeNoSandbox) {
      console.error('WARNING: the Chromium sandbox is OFF. Only use this for testing.');
    }
    const server = matchaServer({ matcha, access: keys });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    const at = (server.address() as AddressInfo).port;
    console.log(
      `Matcha is ready.\n  MCP   http://127.0.0.1:${at}/mcp\n  HTTP  http://127.0.0.1:${at}/v1/`,
    );
    whenStopped(async () => {
      server.close();
      await matcha.close();
    });
  },
};

async function main() {
  const two = positionals.slice(0, 2).join(' ');
  const [name, args] = Object.hasOwn(commands, two)
    ? [two, positionals.slice(2)]
    : [positionals[0] ?? '', positionals.slice(1)];
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (values.help || !command) {
    console.log(help);
    if (!values.help && positionals.length > 0) process.exitCode = 1;
    return;
  }
  await command(args);
}

main().catch((error: unknown) => {
  console.error(error instanceof MatchaError ? error.message : error);
  process.exit(1);
});
