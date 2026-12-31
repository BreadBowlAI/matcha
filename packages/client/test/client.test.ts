import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { connect } from '../src/index.ts';

/** What the Matcha at the other end says. */
let answer: { status?: number; version?: string; body: object };
let server: Server;
let url: string;

beforeAll(async () => {
  server = createServer((_request, response) => {
    if (answer.version) response.setHeader('matcha-version', answer.version);
    response.writeHead(answer.status ?? 200).end(JSON.stringify(answer.body));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

const ask = (version?: string) =>
  connect({ url, key: 'k', ...(version && { version }) }).call('vault', {});
const both = 'This is Matcha 0.2.0, and it talks to Matcha 0.1.0.';

it('reads an answer of a newer Matcha, with what it does not know yet', async () => {
  answer = { version: '0.3.0', body: { link: 'https://x', until: 'tomorrow' } };
  expect(await ask('0.2.0')).toEqual(answer.body);
});

it('waits as long as it takes, and fetch does not', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
  answer = { body: { link: 'https://x' } };
  expect(await ask()).toEqual(answer.body);
  vi.unstubAllGlobals();
});

it('says so when the answer of another Matcha is not one that it can read', async () => {
  answer = { version: '0.1.0', body: { address: 'https://x' } };
  await expect(ask('0.2.0')).rejects.toMatchObject({
    code: 'NOT_SUPPORTED',
    message: `The answer is not one that this can read. ${both}`,
  });
});

it('names both when one of them does not know what the other wants', async () => {
  const error = { code: 'BAD_INPUT', message: 'input: Unrecognized key: "until"' };
  answer = { status: 400, version: '0.1.0', body: { error } };
  await expect(ask('0.2.0')).rejects.toThrow(`${error.message}\n${both}`);
  // Not when that can't be the reason.
  for (const version of ['0.1.0', undefined]) {
    await expect(ask(version)).rejects.toThrow(new RegExp(`${error.message}$`));
  }
  answer.body = { error: { code: 'REF_STALE', message: 'Look again.' } };
  await expect(ask('0.2.0')).rejects.toThrow(/^Look again\.$/);
});
