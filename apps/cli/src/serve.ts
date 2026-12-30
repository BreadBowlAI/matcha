import { randomBytes } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { MatchaClient } from '@matcha/client';
import type { Access, Principal } from '@matcha/core';
import { takeLock } from '@matcha/local';
import type { MatchaError } from '@matcha/protocol';
import type { ServerOptions } from '@matcha/server';
import { z } from 'zod';
import { type Here, hereFile, home, version } from './places.js';
import { TAKEN } from './reach.ts';
import { run } from './run.ts';
import { watchForNewer } from './update.ts';

export interface ServeOptions {
  port: number;
  /** Which network to listen on. Only this machine, unless told otherwise. */
  listen: string;
  /** How people reach this Matcha from elsewhere, like https://matcha.example.ts.net */
  address?: string | undefined;
  /** A command started this. The browser of this environment starts now, if it says one. */
  ready?: string | undefined;
}

const newWord = () => randomBytes(32).toString('base64url');

export async function serve({ port, listen, address, ready }: ServeOptions): Promise<void> {
  const release = await takeLock(join(home(), 'lock.db'), 'Matcha is already running here.').catch(
    (error: MatchaError) => {
      if (ready === undefined || error.code !== 'ENV_BUSY') throw error;
      console.log(error.message);
      process.exit(TAKEN);
    },
  );
  // These take long to load. When many commands come at once, each starts a Matcha, and only one
  // of those gets this far.
  const [{ compose, keysIn }, { matchaServer }] = await Promise.all([
    import('./compose.ts'),
    import('@matcha/server'),
  ]);
  let url = '';
  const linkFor = (path: string) => new URL(path, address ?? url).href;
  const { matcha, courier, chromium } = await compose(home(), linkFor);
  // When this fails, the first command tries again and says why.
  if (ready) matcha.prepare('local', ready).catch(() => {});

  // The agent on this machine gets a key made for this run. Others need one from "key new".
  const [key, hello, proof] = [newWord(), newWord(), newWord()];
  const local: Principal = {
    ...{ tenant: 'local', agent: 'agent', environments: 'all', may: 'act' },
    is_local: true,
  };
  const keys = keysIn(home());
  const access: Access = {
    authenticate: async (given) => (given === key ? local : keys.authenticate(given)),
  };

  const hosts = address ? [new URL(address).hostname] : [];
  const connect: typeof courier.connect = (...all) => courier.connect(...all);
  // Reading the words and writing the answer here saves loading all of it for each command.
  let news: string | undefined;
  const typed = async (line: unknown, call: (name: string, input: unknown) => Promise<unknown>) => {
    const { words, env, input } = z
      .object({
        words: z.array(z.string()),
        env: z.string().optional(),
        input: z.string().optional(),
      })
      .parse(line);
    const said = await run(words, { env, input, call: call as MatchaClient['call'] });
    // Nothing means that the command line does it by itself. And a program reads what --json says.
    if (!said || !news || words.includes('--json')) return said ?? {};
    const err = [said.err, `! ${news}`].filter(Boolean).join('\n');
    news = undefined;
    return { ...said, err };
  };
  const mcp: ServerOptions['mcp'] = async ({ call, request, response, body }) => {
    // Only loaded when someone comes this way. Matcha starts much sooner without it.
    const [{ mcpServer }, { StreamableHTTPServerTransport }] = await Promise.all([
      import('./mcp.ts'),
      import('@modelcontextprotocol/sdk/server/streamableHttp.js'),
    ]);
    // No session id: each request stands alone, and the key decides who is calling.
    const one = mcpServer({ version, call: call as MatchaClient['call'] });
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    response.on('close', () => void one.close());
    await one.connect(transport as Parameters<typeof one.connect>[0]);
    await transport.handleRequest(request, response, body);
  };
  const server = matchaServer({
    ...{ matcha, access, hosts, typed, mcp, connect, version },
    proof: { hello, proof },
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, listen, resolve);
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let stopping = false;
  const sayHere = async (notice?: string) => {
    if (stopping) return;
    const known = { url, key, pid: process.pid, hello, proof, version };
    const here: Here = notice ? { ...known, notice } : known;
    await writeFile(`${hereFile()}.new`, JSON.stringify(here), { mode: 0o600 });
    await rename(`${hereFile()}.new`, hereFile());
  };
  if (chromium) {
    const notice =
      'Getting Chromium, the browser. That is only this once, and takes about a minute.';
    console.log(notice);
    await sayHere(notice);
    chromium
      .get()
      .then(() => console.log('Chromium is here.'))
      .catch((error: Error) => console.error(error.message))
      .finally(() => sayHere());
  } else await sayHere();

  if (process.env.MATCHA_UNSAFE_NO_SANDBOX === '1') {
    console.error('WARNING: the Chromium sandbox is OFF. Only use this for testing.');
  }
  console.log(`Matcha is ready on ${address ?? url}`);
  // The next command says it once, and the log keeps it.
  watchForNewer((line) => {
    console.log(line);
    news = line;
  });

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
