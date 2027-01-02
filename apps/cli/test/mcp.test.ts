import { operations } from '@matcha/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { linesOf } from '../src/all.ts';
import { about, mcpServer, type Plug, program } from '../src/mcp.ts';
import { findCommand, readWords } from '../src/words.ts';

const PNG = 'iVBORw0KGgoAAAANSUhEUg==';

const RAN = {
  ...{ tab: '', url: 'https://shop.example.com/', title: '', hidden: [], notices: [] },
  ...{ did: ['shop.example.com get'], seen: [], problems: [], not_done: [], said: [] },
  ...{ added: [], gone: [], now: [], page: [], left_out: 0 },
};

async function plugged(call: (name: string, input: object) => Promise<object>) {
  const server = mcpServer({ version: '1', call: call as Plug['call'], known: ' More.' });
  const client = new Client({ name: 'test', version: '1' });
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(theirs as never), client.connect(ours as never)]);
  const say = (args: object) => client.callTool({ name: 'matcha', arguments: { ...args } });
  return { client, say };
}

describe('what an agent reads before its first call', () => {
  const examples = [...about.matchAll(/^ {2}(\S.*)$/gm)].map(([, line = '']) => line);

  it('only shows commands that work', () => {
    expect(examples.length).toBeGreaterThan(12);
    for (const words of linesOf(examples.join('\n'))) {
      const { name, rest } = findCommand(words);
      const input = readWords(name, rest, () => '');
      const files = (input.files as string[] | undefined)?.map((one) => ({ name: one, data: '' }));
      const parsed = operations[name].input.safeParse({ ...input, ...(files && { files }) });
      expect(parsed, words.join(' ')).toMatchObject({ success: true });
    }
  });

  it('names only parts of the guide that are there', async () => {
    const { say } = await plugged(() => Promise.reject(new Error('not asked')));
    const parts = [...about.matchAll(/docs ([\w-]+)/g)].map(([line]) => line);
    expect(parts).toHaveLength(5);
    for (const commands of parts) {
      expect(await say({ commands })).toMatchObject({
        ...{ isError: false, content: [{ text: expect.stringMatching(/^## /) }] },
      });
    }
  });

  it('is short enough that no program cuts it, and says the most important things first', () => {
    // Claude Code shows this much of it. An older one shows half.
    expect(about.length).toBeLessThan(4096);
    for (const word of ['open', 'do t1', '"run"', "on('shop.example.com')", 'see:Total']) {
      expect(about.slice(0, 2048)).toContain(word);
    }
  });
});

describe('the tool that takes commands', () => {
  it('says the same as the command line, and gives pictures with it', async () => {
    const tab = { tab: 't1', url: 'https://shop.example.com/', title: 'Shop' };
    const call = vi.fn(async (name: string) =>
      name === 'screenshot'
        ? {
            ...{ ...tab, notices: ['One.'] },
            files: [{ name: 't1.png', size: 16, hidden: [], data: PNG }],
          }
        : { ...tab, page: '# Tea', hidden: [], notices: [], left_out: 0 },
    );
    const { say, client } = await plugged(call);
    expect(client.getInstructions()).toMatch(/ More\.$/);
    const { content } = await say({ commands: 'look t1\nscreenshot t1' });
    const [text, picture, ...others] = content as { type: string; text: string }[];
    expect(text?.text).toContain('=== look t1\nt1  Shop  https://shop.example.com/\n');
    expect(text?.text).toContain('\nt1.png  (16 bytes)\n');
    expect(text?.text).toContain('! One.');
    expect(text?.text).not.toContain(PNG);
    expect(picture).toEqual({ type: 'image', data: PNG, mimeType: 'image/png' });
    expect(others).toEqual([]);
  });

  it.each([
    ['in "input"', { commands: 'run', input: program }],
    ['in "input", as with a text', { commands: 'run -', input: program }],
    ['the way it is in a terminal', { commands: `matcha run <<'END'\n${program}\nEND\n` }],
    ['right below', { commands: `run\n${program}` }],
  ])('takes a program: %s', async (_, given) => {
    const call = vi.fn(async () => RAN);
    const { say } = await plugged(call);
    expect(await say(given)).toMatchObject({
      ...{ isError: false, content: [{ text: 'Did: shop.example.com get.\nDone.' }] },
    });
    expect(call.mock.calls).toEqual([['run', expect.objectContaining({ code: program })]]);
  });

  it('still takes a shortcut with other lines below it', async () => {
    const call = vi.fn(async () => RAN);
    const { say } = await plugged(call);
    await say({ commands: 'run crates.io find words=tea\nrun crates.io find words=milk' });
    expect(call.mock.calls.map((one) => (one as unknown[])[1])).toMatchObject([
      { tab: 'crates.io', name: 'find' },
      { tab: 'crates.io', name: 'find' },
    ]);
  });

  it('never asks for what it may not say', async () => {
    const call = vi.fn(async () => ({}));
    const { say } = await plugged(call);
    for (const commands of ['secret write .env A=b', 'upload t1 CV a.pdf', 'exec -- env', 'stop']) {
      expect(await say({ commands })).toMatchObject({ isError: true });
      const both = await say({ commands: `${commands}\n${commands}` });
      expect(both).toMatchObject({ content: [{ text: expect.stringContaining('2 of 2 not') }] });
    }
    expect(call).not.toHaveBeenCalled();
  });

  it('helps when it is used in another way', async () => {
    const call = vi.fn(async () => ({ environments: [], asks: [], notices: [] }));
    const { say, client } = await plugged(call);
    expect(await say({})).toMatchObject({ isError: true });
    expect(await client.callTool({ name: 'open', arguments: {} })).toMatchObject({
      ...{ isError: true, content: [{ text: 'The only tool is "matcha".' }] },
    });
    expect(await say({ commands: 'look "t1' })).toMatchObject({
      ...{ isError: true, content: [{ text: expect.stringContaining('never closed') }] },
    });
    for (const commands of [
      "matcha all <<'END'\nhelp look\nEND\n",
      'all\nhelp look',
      'help look',
    ]) {
      expect(await say({ commands }), commands).toMatchObject({
        ...{ isError: false, content: [{ text: expect.stringMatching(/^matcha look <tab>/) }] },
      });
    }
  });
});
