import { readFileSync } from 'node:fs';
import { operations } from '@matcha/protocol';
import { describe, expect, it } from 'vitest';
import { linesOf } from '../../cli/src/all.ts';
import { findCommand, readWords } from '../../cli/src/words.ts';
import { files } from '../src/logo.ts';
import { page } from '../src/page.ts';

describe('the logo', () => {
  const icon = files['matcha-icon.svg'] ?? '';
  const numbers = (shape = '') => (shape.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

  it('has a left line that is the right one in a mirror', () => {
    const [left, right] = [...icon.matchAll(/ d="([^"]+)"/g)].map(([, d = '']) =>
      [...d.matchAll(/([\d.]+) ([\d.]+)(?=[AZ])/g)].map(([, x, y]) => [Number(x), Number(y)]),
    );
    expect(left).toHaveLength(7);
    left?.forEach(([x = 0, y], i) => {
      expect(right?.[i]?.[0]).toBeCloseTo(512 - x, 2);
      expect(right?.[i]?.[1]).toBe(y);
    });
  });

  it('stands in the middle of the icon', () => {
    const [handle, line] = (icon.match(/<rect x[^>]+>/g) ?? []).map(numbers);
    const [x = 0, top = 0, width = 0] = handle ?? [];
    const [, y = 0, , height = 0] = line ?? [];
    expect(x + width / 2).toBe(256);
    expect(512 - (y + height)).toBeCloseTo(top, 2);
  });

  it.each(Object.entries(files))('%s in assets is what the code draws', (name, file) => {
    const saved = readFileSync(new URL(`../../../assets/${name}`, import.meta.url), 'utf8');
    expect(saved, 'Run `pnpm site` to draw it again').toBe(file);
  });
});

describe('the homepage', () => {
  const html = page();

  it('is complete, and every link in it goes somewhere', () => {
    expect(html).not.toMatch(/<!--|undefined|NaN/);
    const all = (attribute: string) =>
      [...html.matchAll(new RegExp(` ${attribute}="([^"]*)"`, 'g'))].map(([, value = '']) => value);
    const ids = all('id');
    expect(new Set(ids).size).toBe(ids.length);
    const links = all('href').filter((to) => to.startsWith('#'));
    expect(ids).toEqual(expect.arrayContaining(links.map((to) => to.slice(1))));
    expect(ids).toEqual(expect.arrayContaining([...all('aria-controls'), ...all('data-copy')]));
  });

  it('only shows commands that work', () => {
    const words = (tags: string) =>
      tags
        .replace(/<[^>]*>/g, '')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&');
    const shown = [...html.matchAll(/<(code|pre)\b[^>]*>(.*?)<\/\1>/gs)]
      .flatMap(([, , code = '']) => words(code).split('\n'))
      .map((line) => line.replace(/^\$ /, ''))
      .filter((line) => line.startsWith('matcha ') && line !== 'matcha docs');
    expect(shown.length).toBeGreaterThan(9);
    for (const line of shown) {
      const [typed = []] = linesOf(line.replace(/^matcha /, ''));
      const { name, rest } = findCommand(typed);
      const input = readWords(name, rest, (path) => path ?? '');
      expect(operations[name].input.safeParse(input), line).toMatchObject({ success: true });
    }
  });
});
