import { describe, expect, it } from 'vitest';
import { type Facts, pick } from '../src/fields.ts';
import { NOT_SIGNING_IN, PASSKEY_BUTTON } from '../src/signing-in.ts';

const field = (type: string, words: string, autocomplete = '', more: Partial<Facts> = {}) => ({
  ...{ type, words, autocomplete, usable: true, form: 0 },
  ...more,
});
const hidden = { usable: false };

/** Modelled on how well-known sites build their sign-in pages. */
const pages: [string, Facts[], ReturnType<typeof pick>][] = [
  [
    'user name and password together',
    [
      field('text', 'login login_field Username or email address', 'username webauthn'),
      field('password', 'password Password', 'current-password'),
    ],
    { asks: 'password', at: 1, user: 0 },
  ],
  [
    'the user name first, with the password still hidden',
    [
      field('email', 'identifier identifierId Email or phone', 'username webauthn'),
      field('password', 'hiddenPassword', '', hidden),
    ],
    { asks: 'user name', at: 0 },
  ],
  [
    'the password on a second page, with the user name kept but hidden',
    [
      field('email', 'identifier', '', hidden),
      field('password', 'Passwd Enter your password', 'current-password webauthn'),
    ],
    { asks: 'password', at: 1 },
  ],
  [
    'a code from an app',
    [field('text', 'app_otp app_totp Authentication code XXXXXX', 'one-time-code')],
    { asks: 'code', at: 0 },
  ],
  [
    'a code, on a site that only says so in words',
    [field('tel', 'q'), field('tel', 'Enter the 6-digit code')],
    { asks: 'code', at: 1 },
  ],
  [
    'a code in a password field',
    [field('password', 'otp-field Security code')],
    { asks: 'code', at: 0 },
  ],
  [
    'user name, password and code in one form',
    [
      field('email', 'email E-Mail Address'),
      field('password', 'password Password'),
      field('text', 'totpmfa Enter your MFA Code: 123456'),
    ],
    { asks: 'password', at: 1, user: 0, code: 2 },
  ],
  [
    'a field with no name before the password',
    [field('text', 'search', '', { form: 1 }), field('text', 'fld1'), field('password', 'fld2')],
    { asks: 'password', at: 2, user: 1 },
  ],
  [
    'making an account',
    [field('email', 'email'), field('password', 'pw'), field('password', 'pw_again')],
    { asks: 'new password', at: 2 },
  ],
  [
    'signing in and making an account next to each other',
    [
      field('text', 'acct', 'username'),
      field('password', 'pw', 'current-password'),
      field('text', 'acct', 'username', { form: 1 }),
      field('password', 'pw', 'new-password', { form: 1 }),
    ],
    { asks: 'password', at: 1, user: 0 },
  ],
  [
    'changing a password',
    [field('password', 'old', 'current-password'), field('password', 'new', 'new-password')],
    { asks: 'new password', at: 1 },
  ],
  [
    'nothing: a search box, a coupon and a check mark',
    [field('search', 'q'), field('text', 'Coupon code'), field('checkbox', 'remember login')],
    undefined,
  ],
];

describe('what a page asks for', () => {
  it.each(pages)('is found: %s', (_, facts, expected) => {
    expect(pick(facts)).toEqual(expected);
  });
});

describe('the button for a passkey', () => {
  const isIt = (name: string) => PASSKEY_BUTTON.test(name) && !NOT_SIGNING_IN.test(name);

  it.each([
    'Sign in with a passkey',
    'Login with Passkey',
    'Use a security key',
    ' Passkey ',
    'Continue with face, fingerprint or PIN',
  ])('is: %s', (name) => expect(isIt(name)).toBe(true));

  it.each([
    'passkeys.dev',
    'Make a passkey',
    'What is a passkey?',
    'Learn how to use passkeys',
    'Sign in with Google',
    'Sign up with a passkey',
  ])('is not: %s', (name) => expect(isIt(name)).toBe(false));
});
