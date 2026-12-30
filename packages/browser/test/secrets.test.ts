import { setTimeout as sleep } from 'node:timers/promises';
import { type Secret, toHideOf } from '@matcha/core';
import type { ElementHandle, Page } from 'playwright-core';
import { expect, it } from 'vitest';
import { Secrets } from '../src/secrets.ts';
import type { Tab } from '../src/tab.ts';

const shop: Secret = {
  name: 'shop',
  kind: 'login',
  sites: ['shop.test'],
  value: 'maple-tr33house',
};

/** A page with one field to type a password in. */
function setup() {
  const at = { text: '' };
  const field = {
    contentFrame: async () => null,
    evaluate: async () => ({ text: at.text, also: [] }),
    getAttribute: async () => 'password',
    ownerFrame: async () => ({ url: () => 'https://shop.test/login', parentFrame: () => null }),
    inputValue: async () => at.text,
    fill: async (text: string) => {
      at.text = text;
    },
  };
  const evaluateHandle = async () => ({ asElement: () => field, dispose: async () => {} });
  const page = { mainFrame: () => ({ evaluateHandle }) } as unknown as Page;
  const secrets = new Secrets({
    name: 'main',
    context: { cookies: async () => [] } as never,
    secrets: async () => [shop],
    toHide: async () => toHideOf(shop),
    keep: async () => {},
    censor: {} as never,
    nextHidden: () => 'h1',
  });
  const erase = () =>
    secrets.press({ id: 't1', page } as Tab, 'Backspace', async () => {
      await sleep(20);
      at.text = at.text.slice(0, -1);
    });
  const fill = async () =>
    (await secrets.preparePut(page, field as unknown as ElementHandle, shop, 'value'))();
  return { at, erase, fill };
}

it('lets no key land in a secret that is filled in right then', async () => {
  const { at, erase, fill } = setup();
  await Promise.all([erase(), fill(), erase()]);
  expect(at.text).toBe(shop.value);
  await expect(erase()).rejects.toThrow('The field has [secret: shop] in it');
  expect(at.text).toBe(shop.value);
});
