import { describe, expect, it } from 'vitest';
import { checkAddress } from '../src/index.ts';

describe('addresses', () => {
  it.each([
    'http://localhost:3000',
    'http://127.0.0.1',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://10.1.2.3',
    'http://192.168.1.1',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[fd00::1]/',
    'http://router',
    'http://printer.local./',
    'http://app.localhost',
    'http://localhost.localdomain',
    'http://ip6-localhost./',
  ])('blocks %s', (address) => {
    expect(() => checkAddress(address, false)).toThrow(/Private network/);
    expect(checkAddress(address, true)).toMatch(/^http/);
  });

  it('allows public pages, and nothing that is not a web page', () => {
    expect(checkAddress('https://example.com', false)).toBe('https://example.com/');
    expect(checkAddress('http://8.8.8.8/', false)).toBe('http://8.8.8.8/');
    for (const site of ['http://10.example.com/', 'http://mylocal.test/']) {
      expect(checkAddress(site, false)).toBe(site);
    }
    for (const address of ['file:///etc/passwd', 'data:text/html,hi', 'view-source:https://a.b']) {
      expect(() => checkAddress(address, true)).toThrow(/Only http/);
    }
  });
});
