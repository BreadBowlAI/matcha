import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Runner, type Secret, toHideOf } from '@matcha/core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { testHost } from './setup.ts';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const SIGNS = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
const COUNT = Number(process.env.PASSWORDS ?? 60);

/** Always the same ones, so that a mistake shows every time. */
function passwords(): string[] {
  let seed = 7;
  const next = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  const roll = (from: string, length: number) =>
    Array.from({ length }, () => from[next(from.length)]).join('');
  const kinds = [
    () => roll(LETTERS + SIGNS, 20 + next(45)),
    // A long part without signs in it looks like a key by itself.
    () => `${roll(LETTERS + SIGNS, 4)}"${roll(LETTERS, 20)}${roll(SIGNS, 1)}^${roll(LETTERS, 6)}`,
    () => `my ${roll(LETTERS, 20)}! ${roll(LETTERS, 7)}`,
    () => `${roll(LETTERS, 7)}'${roll(LETTERS, 18)}<${roll(LETTERS, 7)}`,
  ];
  return Array.from({ length: COUNT }, (_, at) => kinds[at % kinds.length]?.() ?? '');
}
/** Of the first one half was shown, and the other half could be saved as a key. */
const all = ['jDCNbAE-r8xw8XCXrk*b&T"K^cb,_39v', ...passwords()];
/** The vault does not know these. Someone types them. */
const others = all.map((value) => value.slice(9) + value.slice(0, 9));
const some = [...all.keys()].slice(0, 6);

const inHtml = (text: string) => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
const shown = (value: string, at: number) => {
  const [text, address] = [inHtml(value), encodeURIComponent(value)];
  return `<h2>${text}</h2><p>${text}</p><p>Password: ${text}</p><p>password=${text}</p>
    <p>Use ${text}, and then go on.</p><p>"${text}"</p><p>(${text})</p>
    <input aria-label="Field ${at}" value="${text}"><textarea aria-label="Text ${at}">${text}</textarea>
    <a href="/x?password=${inHtml(address)}&n=1">Link ${at}</a><a href="/y/${inHtml(address)}">To ${text}</a>
    <button aria-label="Copy ${text}">Copy</button><img alt="${text}" src="data:,">
    <pre>${inHtml(JSON.stringify({ password: value, note: `a ${value} b` }))}</pre>
    <pre>one\ntwo ${text}\nthree</pre><table><tr><td>${text}</td><td>${at}</td></tr></table>`;
};
const site = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://site.test');
  const [, what, at] = url.pathname.split('/');
  const value = all[Number(at)] ?? '';
  if (what === 'data') {
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({ password: value, note: value, rows: [{ about: `a ${value} b` }] }),
    );
    return;
  }
  response.setHeader('content-type', 'text/html');
  const page = all.map(shown).join('');
  const pages: Record<string, string> = {
    all: page,
    later: `<button onclick="fetch('/all').then((one) => one.text()).then((html) => { put.innerHTML = html })">
      Show</button><div id="put"></div>`,
    // Only what can be used gets a ref.
    button: `<div role="button" tabindex="0" aria-label="All of them">${page}</div>`,
    field: `<input type="password" aria-label="Password" id="p">
      <button onclick="p.type = 'text'; put.textContent = 'It is ' + p.value; document.title = p.value">
      Show it</button><p id="put"></p>`,
    // Like the page of a router.
    fixed: `<input type="password" aria-label="Password" readonly value="${inHtml(others[Number(at)] ?? '')}">
      <p>Now it is ${inHtml(others[Number(at)] ?? '')}</p>`,
    one: `<title>${inHtml(value)}</title><button onclick="fetch('/data/${at}')">Ask</button>
      <button onclick="alert(${inHtml(JSON.stringify(value))})">Say it</button>`,
  };
  response.end(pages[what ?? '']);
});

let runner: Runner;
let origin = '';
beforeAll(async () => {
  await once(site.listen(0, '127.0.0.1'), 'listening');
  const { port } = site.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;
  const vault = all.map(
    (value, at): Secret => ({
      ...{ name: `login-${at}`, kind: 'login', sites: [`127.0.0.1:${port}`], value },
    }),
  );
  const host = await testHost();
  const hidden = vault.flatMap(toHideOf);
  runner = await host.start({
    environment: { tenant: 'local', id: 'parts', settings: {} },
    secrets: async () => vault,
    toHide: async () => hidden,
    keep: async () => {},
    manifests: async () => [],
  });
});
afterAll(async () => {
  await runner?.stop();
  site.close().closeAllConnections();
});

const wordsIn = (data: unknown): string[] =>
  typeof data === 'string'
    ? [data]
    : typeof data === 'object' && data !== null
      ? Object.values(data).flatMap(wordsIn)
      : [];

/** The pieces of passwords that can be read in an answer. Five letters are no accident. */
function leftIn(answer: unknown): string[] {
  const text = wordsIn(answer).join('\n');
  return [...all, ...others].flatMap((value) =>
    Array.from({ length: value.length - 4 }, (_, at) => value.slice(at, at + 5))
      .filter((part) => text.includes(part))
      .slice(0, 1)
      .map((part) => {
        const at = text.indexOf(part);
        return `${value} -> ${text.slice(Math.max(0, at - 60), at + 40).replaceAll('\n', '⏎')}`;
      }),
  );
}

const refOf = (lines: string[], name: string) =>
  new RegExp(`"${name}" \\[(\\w+)\\]`).exec(lines.join('\n'))?.[1] ?? '';

it.each([
  // First, while nothing has shown any of them yet.
  [
    'one that was filled in, or typed by someone',
    async () => {
      const answers: unknown[] = [];
      for (const at of [...some, ...some]) {
        const { tab, lines } = await runner.open(`${origin}/field`);
        const ref = refOf(lines, 'Password');
        const typed = { do: 'type', ref, text: others[at] ?? '', enter: false } as const;
        const isFirst = answers.length < some.length * 4;
        answers.push(
          await (isFirst ? runner.fill(tab, ref, `login-${at}`) : runner.act(tab, typed)),
          await runner.act(tab, { do: 'click', ref: refOf(lines, 'Show it') }),
          await runner.look(tab),
          await runner.tabs(),
        );
        await expect(runner.save(tab, ref, { name: 'out', as: 'key' })).rejects.toThrow(
          'a field to',
        );
        await runner.close(tab);
      }
      return answers;
    },
  ],
  ['a page', () => runner.open(`${origin}/all`)],
  ['a page that nobody opened', () => runner.glance(`${origin}/all`, ['copy'])],
  [
    'what is new on a page',
    async () => {
      const { tab, lines } = await runner.open(`${origin}/later`);
      const change = await runner.act(tab, { do: 'click', ref: refOf(lines, 'Show') });
      expect(change.added.length + (change.lines?.length ?? 0)).toBeGreaterThan(COUNT);
      return change;
    },
  ],
  [
    'the HTML',
    async () => {
      const { tab, lines } = await runner.open(`${origin}/button`);
      const { html } = await runner.html(tab, refOf(lines, 'All of them'));
      expect(html).toContain('login-1]');
      return html;
    },
  ],
  [
    'one in a field that nobody can type in',
    () => Promise.all(some.map((at) => runner.open(`${origin}/fixed/${at}`))),
  ],
  [
    'titles, alerts and data',
    async () => {
      const answers: unknown[] = [];
      for (const at of some) {
        const { tab, lines, ...rest } = await runner.open(`${origin}/one/${at}`);
        answers.push(
          lines,
          rest,
          await runner.act(tab, { do: 'click', ref: refOf(lines, 'Say it') }),
        );
        answers.push(await runner.act(tab, { do: 'click', ref: refOf(lines, 'Ask') }));
        const list = await runner.requests(tab);
        const [asked] = list.filter(({ url }) => url.includes('/data/'));
        answers.push(list, await runner.requestOf(tab, asked?.request ?? ''), await runner.tabs());
        answers.push(await runner.open(`${origin}/data/${at}`));
        answers.push(
          await runner.request({ url: `${origin}/data/${at}`, method: 'GET', headers: [] }),
        );
        await runner.close(tab);
      }
      return answers;
    },
  ],
])('shows no piece of a password: %s', async (_, answer) => {
  const given = await answer();
  expect(leftIn(given)).toEqual([]);
  // With a number, a part of one could be saved as a key.
  expect(wordsIn(given).filter((text) => /hidden h\d/.test(text))).toEqual([]);
});
