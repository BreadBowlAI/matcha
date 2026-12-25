import { randomBytes } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Access, Principal } from '@matcha/core';
import { takeLock } from '@matcha/local';
import { matchaServer } from '@matcha/server';
import { compose, keysIn } from './compose.ts';
import { type Here, hereFile, home } from './places.ts';

export interface ServeOptions {
  port: number;
  /** Which network to listen on. Only this machine, unless told otherwise. */
  listen: string;
  /** How people reach this Matcha from elsewhere, like https://matcha.example.ts.net */
  address?: string | undefined;
}

export async function serve({ port, listen, address }: ServeOptions): Promise<void> {
  const release = await takeLock(join(home(), 'lock'), 'Matcha is already running here.');
  let url = '';
  const linkFor = (token: string) => new URL(`/ask/${token}`, address ?? url).href;
  const { matcha, courier } = await compose(home(), linkFor);

  // The agent on this machine gets a key made for this run. Others need one from "key new".
  const key = randomBytes(32).toString('base64url');
  const local: Principal = { tenant: 'local', agent: 'agent', environments: 'all', may: 'act' };
  const keys = keysIn(home());
  const access: Access = {
    authenticate: async (given) => (given === key ? local : keys.authenticate(given)),
  };

  const hosts = address ? [new URL(address).hostname] : [];
  const connect: typeof courier.connect = (...all) => courier.connect(...all);
  const server = matchaServer({ matcha, access, hosts, connect });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, listen, resolve);
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const here: Here = { url, key, pid: process.pid };
  await writeFile(`${hereFile()}.new`, JSON.stringify(here), { mode: 0o600 });
  await rename(`${hereFile()}.new`, hereFile());

  if (process.env.MATCHA_UNSAFE_NO_SANDBOX === '1') {
    console.error('WARNING: the Chromium sandbox is OFF. Only use this for testing.');
  }
  console.log(`Matcha is ready on ${address ?? url}`);

  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, async () => {
      if (stopping) return;
      stopping = true;
      console.log('Saving and stopping.');
      server.close();
      await matcha.stop();
      await rm(hereFile(), { force: true });
      await release();
      process.exit(0);
    });
  }
}
