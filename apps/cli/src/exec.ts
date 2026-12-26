import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { connect } from '@matcha/client';
import { DONE } from '@matcha/courier';
import { MatchaError } from '@matcha/protocol';
import { version } from './places.js';
import { reach } from './reach.ts';
import { readWords, UsageError } from './words.ts';

/** Where different tools look for the list of certificates they trust. */
const TRUSTED = [
  'SSL_CERT_FILE',
  'CURL_CA_BUNDLE',
  'REQUESTS_CA_BUNDLE',
  'GIT_SSL_CAINFO',
  'AWS_CA_BUNDLE',
  'CARGO_HTTP_CAINFO',
  'DENO_CERT',
];

/**
 * Runs a program whose requests go through Matcha, which puts the keys in. The program gets its
 * own pass and its own certificate, and nothing else on this machine trusts that certificate.
 */
export async function exec(words: string[]): Promise<number> {
  const { flags, program } = split(words);
  const [name, ...rest] = program;
  if (!name) throw new UsageError('Which program? Like: matcha exec -- node pay.js', 'help exec');
  const input = readWords('exec', [...flags, name], () => '');
  if (process.env.MATCHA_ENV) input.env ??= process.env.MATCHA_ENV;

  const { url, key } = await reach();
  const proxy = new URL(url);
  if (proxy.protocol !== 'http:') {
    throw new MatchaError(
      'NOT_SUPPORTED',
      'Programs can only use the keys of a Matcha on this machine, or one on your own network that is reached over http.',
    );
  }
  const { pass, certificate } = await connect({ url, key, version }).call('exec', input as never);
  proxy.username = 'matcha';
  proxy.password = pass;

  const folder = await mkdtemp(join(tmpdir(), 'matcha-exec-'));
  try {
    const own = join(folder, 'matcha.pem');
    const all = join(folder, 'all.pem');
    const { SSL_CERT_FILE = '', NODE_EXTRA_CA_CERTS = '' } = process.env;
    const [known, extra] = await Promise.all(
      [SSL_CERT_FILE, NODE_EXTRA_CA_CERTS].map((file) => readFile(file, 'utf8').catch(() => '')),
    );
    await writeFile(own, [extra, certificate].join('\n'));
    await writeFile(all, [known || rootCertificates.join('\n'), extra, certificate].join('\n'));
    const direct = [process.env.NO_PROXY, 'localhost,127.0.0.1,::1'].filter(Boolean).join();
    return await run(name, rest, {
      ...process.env,
      ...{ HTTPS_PROXY: proxy.href, https_proxy: proxy.href, NODE_USE_ENV_PROXY: '1' },
      ...{ NO_PROXY: direct, no_proxy: direct, NODE_EXTRA_CA_CERTS: own },
      ...Object.fromEntries(TRUSTED.map((variable) => [variable, all])),
    });
  } finally {
    await Promise.all([rm(folder, { recursive: true, force: true }), forget(proxy)]);
  }
}

/** The pass ends with the program. When this fails, it ends by itself after a day without use. */
const forget = ({ hostname, port, username, password }: URL) =>
  new Promise<void>((resolve) => {
    const pass = Buffer.from(`${username}:${password}`).toString('base64');
    const headers = { 'proxy-authorization': `Basic ${pass}` };
    const done = () => resolve();
    request({ hostname, port, method: 'CONNECT', path: DONE, headers, timeout: 2000 })
      .once('connect', (_answer, socket) => {
        socket.destroy();
        done();
      })
      .once('timeout', done)
      .once('error', done)
      .end();
  });

/** Flags for Matcha come first. From "--", or the first word without dashes, it is the program. */
function split(words: string[]): { flags: string[]; program: string[] } {
  let at = 0;
  while (words[at]?.startsWith('--') && words[at] !== '--') at += words[at]?.includes('=') ? 1 : 2;
  return { flags: words.slice(0, at), program: words.slice(words[at] === '--' ? at + 1 : at) };
}

function run(name: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(name, args, { env, stdio: 'inherit' });
    // Control-C reaches the program by itself. Wait for it to finish, then tidy up.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.on(signal, () => {
        if (signal !== 'SIGINT') child.kill(signal);
      });
    }
    child.once('error', (error: NodeJS.ErrnoException) =>
      reject(
        error.code === 'ENOENT'
          ? new UsageError(`There is no program called ${name}.`)
          : new UsageError(`Could not run ${name}: ${error.message}`),
      ),
    );
    child.once('exit', (code, signal) =>
      resolve(code ?? 128 + (signal ? constants.signals[signal] : 0)),
    );
  });
}
