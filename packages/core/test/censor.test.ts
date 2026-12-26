import type { Manifest } from '@matcha/manifest';
import { describe, expect, it } from 'vitest';
import { Censor } from '../src/censor.ts';

const manifest: Manifest = {
  site: 'example.com',
  everywhere: [{ hide: 'email' }, { hide: 'phone' }],
  pages: [{ address: '/in/{person}', rules: [{ hide: 'image', linksTo: '/in/*', name: 'photo' }] }],
};
const page = 'https://www.example.com/in/jane';
const setup = () => {
  const censor = new Censor();
  censor.follow([manifest]);
  return censor;
};
const hide = <T>(data: T, address = page, censor = setup()) => censor.at([address]).hide(data);

describe('hiding what a manifest wants hidden', () => {
  it('works in any data, and says what there was', () => {
    const { value, names } = hide({
      url: `${page}?mail=jane%40example.com`,
      lines: ['link "jane@example.com" [e3] -> mailto:jane@example.com', 'term: Phone', '555 1234'],
      status: 200,
      rows: [{ phone: '5551234567', name: 'Jane' }, { phone: null }],
    });
    expect(value).toEqual({
      url: `${page}?mail=[hidden: email]`,
      lines: [
        'link "[hidden: email]" [e3] -> mailto:[hidden: email]',
        'term: Phone',
        '[hidden: phone]',
      ],
      status: 200,
      rows: [{ phone: '[hidden: phone]', name: 'Jane' }, { phone: null }],
    });
    expect(names.sort()).toEqual(['email', 'phone']);
  });

  it('does nothing on other sites, and leaves the same data', () => {
    const data = { lines: ['jane@example.com'] };
    expect(hide(data, 'https://other.example.net/').value).toBe(data);
    // One page inside it is enough.
    const both = setup().at(['https://other.example.net/', page]);
    expect(both.hide(data).value.lines).toEqual(['[hidden: email]']);
  });

  it('keeps data readable for programs', () => {
    const data = { phone: 5551234567, mail: 'a\njane@example.com', more: ['+15551234567'] };
    const { value } = hide(JSON.stringify(data));
    expect(JSON.parse(value)).toEqual({
      phone: '[hidden: phone]',
      mail: 'a\n[hidden: email]',
      more: ['[hidden: phone]'],
    });
  });

  it('knows a phone number again, however it is written', () => {
    const censor = setup();
    const plain = { id: 'x 5551234567 x' };
    expect(hide(plain, page, censor).value).toEqual(plain);
    hide('Call (555) 123-4567', page, censor);
    expect(hide(plain, page, censor).value).toEqual({ id: 'x [hidden: phone] x' });
  });

  it('shows the agent what it wrote by itself', () => {
    const censor = setup();
    censor.heard('me@example.com and +1 555 123 4567');
    const line = 'me@example.com, Me@Example.com, (555) 123-4567, jane@example.com';
    expect(hide(line, page, censor).value).toBe(
      'me@example.com, Me@Example.com, (555) 123-4567, [hidden: email]',
    );
  });

  it('knows the images of a site, also those that come from another host', () => {
    const censor = setup();
    const from = 'https://media.example.net/dms/C56';
    const other = 'https://media.example.net/dms/C57';
    const text = `"${from}" "${other}" "https://media.example.net/app.js"`;
    expect(hide(text, page, censor).value).toBe(text);
    censor.sawImage(page, from);
    expect(hide(text, page, censor).value).toBe(
      '"[hidden: image]" "[hidden: image]" "https://media.example.net/app.js"',
    );
    expect(censor.at([other]).hides('image')).toBe(true);
    // Only where images are hidden.
    censor.sawImage('https://www.example.com/', 'https://cdn.example.net/1');
    expect(censor.at(['https://cdn.example.net/1']).rules).toEqual([]);
  });

  it('finds what looks like one thing, but is in many texts', () => {
    const veil = setup().at([page]);
    const values = (texts: string[]) => veil.find(texts).map(({ value }) => value);
    expect(values(['jane', '@example.com'])).toContain('jane@example.com');
    expect(values(['Phone', '555 1234'])).toEqual(['555 1234']);
    expect(values(['Tea', '12', '2026-12-26'])).toEqual([]);
  });

  it('shows nothing of a site whose manifest can not be read, and all others', () => {
    const censor = new Censor();
    censor.follow([{ site: 'example.com', problem: 'Line 3: There is no .blur().' }, manifest]);
    expect(() => censor.at([page])).toThrow(/manifest of example.com has a mistake.*Line 3/);
    expect(censor.at(['https://other.example.net/']).rules).toEqual([]);
  });
});
