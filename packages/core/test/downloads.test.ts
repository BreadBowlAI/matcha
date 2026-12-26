import { type FromPage, MatchaError, MOST_BYTES } from '@matcha/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadAll } from '../src/downloads.ts';
import type { Downloaded, Runner } from '../src/ports.ts';

const file = (name: string, size = 1): FromPage => ({ name, data: '', size, hidden: [] });

/** Gives for each ref what is written here. */
function tab(gives: Record<string, Partial<Downloaded> | MatchaError>) {
  const runner = {
    open: vi.fn(async () => ({
      tab: 't7',
      url: '',
      title: '',
      lines: [],
      hidden: [],
      notices: [],
    })),
    find: vi.fn(async (_tab: string, name: string) =>
      name === 'Invoice May' ? { ref: 'e5', is: 'button' } : { close: ['Invoice June'] },
    ),
    download: vi.fn(async (from: string, { ref = from }: { ref?: string }) => {
      const one = gives[ref] ?? {};
      if (one instanceof MatchaError) throw one;
      return { files: [], problems: [], notices: [], ...one };
    }),
  };
  const get = (from: string, refs: string[] = [], seconds?: number) =>
    downloadAll(runner as unknown as Runner, { tab: from, refs, seconds });
  return { runner, get };
}

describe('downloadAll', () => {
  afterEach(() => void vi.useRealTimers());

  it('gets what the tab has, or what each thing gives, in order', async () => {
    const { runner, get } = tab({
      t1: { files: [file('kept.csv')] },
      e1: { files: [file('a.csv', 10)] },
      e5: { files: [file('may.pdf', 20)], notices: ['Hello'] },
    });
    expect(await get('t1')).toMatchObject({ files: [file('kept.csv')], what: 'kept.csv' });
    const { files, what, notices } = await get('t1', ['e1', 'Invoice May'], 5);
    expect(files.map(({ name }) => name)).toEqual(['a.csv', 'may.pdf']);
    expect([what, notices]).toEqual(['a.csv, may.pdf', ['Hello']]);
    // What one took is not there for the next.
    expect(runner.download.mock.calls.slice(1)).toEqual([
      ['t1', { ref: 'e1', next: 'Invoice May', ms: 5000, most: MOST_BYTES }],
      ['t1', { ref: 'e5', next: undefined, ms: 5000, most: MOST_BYTES - 10 }],
    ]);
  });

  it('goes through a list that opens first', async () => {
    // The empty answer of a runner: no file, and no problem either.
    const { runner, get } = tab({ e1: {}, e5: { files: [file('may.pdf')] } });
    expect(await get('t1', ['e1', 'Invoice May', 'e2'])).toEqual({
      ...{ files: [file('may.pdf')], what: 'may.pdf' },
      ...{ problems: [], look: undefined, notices: [] },
    });
    // What has a ref was on the page already, so nobody has to wait for it.
    const said = runner.download.mock.calls.map(([, how]) => (how as { next?: string }).next);
    expect(said).toEqual(['Invoice May', undefined, undefined]);
  });

  it('opens the page first when it is not open yet', async () => {
    const { runner, get } = tab({ e5: { files: [file('may.pdf')] } });
    const { notices } = await get('shop.example.com/orders', ['Invoice May']);
    expect(runner.open).toHaveBeenCalledWith('shop.example.com/orders');
    expect(runner.download).toHaveBeenCalledWith('t7', expect.objectContaining({ ref: 'e5' }));
    expect(notices).toEqual(['That page is open in t7.']);
    await expect(get('nonsense', ['Invoice May'])).rejects.toMatchObject({ code: 'BAD_INPUT' });
  });

  it('goes on after one that does not work, and says which', async () => {
    const { get } = tab({
      e1: new MatchaError('REF_STALE', 'e1 is not on the page any more.'),
      e5: { problems: [{ name: 'e5', problem: 'No file came of that.' }], next: 'look t1' },
      e9: { files: [file('c.csv')] },
    });
    const { files, problems, next } = await get('t1', ['e1', 'Invoice May', 'Invoice July', 'e9']);
    expect(files).toEqual([file('c.csv')]);
    expect(problems.map(({ name }) => name)).toEqual(['e1', 'Invoice May', 'Invoice July']);
    expect(problems[2]?.problem).toContain('Invoice June');
    expect(next).toBe('look t1');
  });

  it('never loses a file that is here because of a later one that is not', async () => {
    const gone = new MatchaError('SITE_CHANGED', 'The site has not answered yet.');
    const { get } = tab({ e1: gone, e2: { files: [file('b.csv')] } });
    await expect(get('t1', ['e1', 'e2'])).rejects.toBe(gone);
    const { files, problems } = await get('t1', ['e2', 'e1']);
    expect(files).toEqual([file('b.csv')]);
    expect(problems).toEqual([{ name: 'e1', problem: gone.message }]);
  });

  it('answers before programs stop listening, and says what is left to do', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { runner, get } = tab({ e1: { files: [file('a.csv')] } });
    const quick = runner.download.getMockImplementation();
    runner.download.mockImplementation(async (from, how: { ref?: string; ms?: number }) => {
      vi.setSystemTime(Date.now() + (how.ms ?? 0));
      return (await quick?.(from, how)) as Downloaded;
    });
    const { files, problems, next } = await get('t1', ['e1', 'e2', 'e3', 'e4'], 150);
    expect(files).toEqual([file('a.csv')]);
    // The second gets what is left, and nobody waits for the others.
    expect(runner.download.mock.calls.map(([, how]) => (how as { ms: number }).ms)).toEqual([
      150_000, 120_000,
    ]);
    expect(problems.map(({ name }) => name)).toEqual(['e3', 'e4']);
    expect(next).toBe('download t1 e3');
  });
});
