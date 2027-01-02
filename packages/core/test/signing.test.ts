import { readManifest } from '@matcha/manifest';
import type { SecretInfo } from '@matcha/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { Runner, Target } from '../src/ports.ts';
import { signIn, signUp } from '../src/signing.ts';

const site = 'club.example';
const login: SecretInfo = {
  ...{ name: 'club', kind: 'login', sites: [site], username: 'ada@example.com' },
  has: ['password'],
};
const words = 'click, code, fill, go, maybe, my, passkey, password, see, via';
const read = (what: string) =>
  readManifest(
    `import { ${words}, site } from 'matcha'; export default site('${site}', {${what}})`,
  );

/** A site where everything is there that these names say, and what is done to it. */
function world(what: string, things: string[] = [], known: SecretInfo | null = login) {
  const manifest = read(what);
  const done: string[] = [];
  let held = known ?? undefined;
  const look = async (url = `https://${site}/`) => ({
    ...{ tab: 't1', url, title: '', lines: [], hidden: [], notices: [] },
  });
  const change = async (said: string) => {
    done.push(said);
    return { ...(await look()), lines: undefined, added: [], gone: [], now: ['+ new'] };
  };
  const runner = {
    ...{ open: vi.fn(look), look: vi.fn(() => look()), tabs: vi.fn(async () => [await look()]) },
    find: vi.fn(async (_tab: string, name: string): Promise<Target> => {
      const at = things.indexOf(name);
      return at < 0 ? { close: [], isStill: true } : { ref: `e${at}`, is: 'field' };
    }),
    act: vi.fn((_tab: string, { do: verb, ...rest }: { do: string }) =>
      change(`${verb} ${Object.values(rest).join(' ')}`),
    ),
    fill: vi.fn((_tab: string, ref: string, name: string, { code }: { code: boolean }) =>
      change(`fill ${ref} ${name}${code ? ' code' : ''}`),
    ),
    signIn: vi.fn(async () => ({ ...(await look()), signed_in: true, did: ['by itself'] })),
    signedIn: vi.fn(async (_tab: string, _name: string, { did }: { did: string[] }) => ({
      ...{ ...(await look()), signed_in: true, did },
    })),
    wait: vi.fn(async () => ({ found: false })),
  };
  const waysTo = async (key: 'signIn' | 'signUp') =>
    manifest[key].length > 0 ? { site, ways: manifest[key] } : undefined;
  const keep = vi.fn(async ({ password, ...more }: Parameters<Needs['keep']>[0]) => {
    held = { name: 'club', kind: 'login', ...more, has: password ? ['password'] : [] };
  });
  const needs = { waysTo, known: async () => held, keep };
  const go = runner as unknown as Runner;
  return {
    ...{ runner, done, keep },
    enter: (more = {}) => signIn(go, needs, { secret: 'club', ...more }),
    join: (blanks: string[], more = {}) =>
      signUp(go, needs, { secret: 'club', tab: site, blanks, seconds: 0, max: 100, ...more }),
  };
}
type Needs = Parameters<typeof signUp>[1];

const byPassword = "[go('/in'), fill('Mail', my.email), fill('Word', my.password), click('Enter')]";
const byCode = "[go('/in'), fill('Mail', my.email), fill('Code', code.fromEmail()), see('Hi')]";
const byPasskey = "[go('/in'), click('Touch', my.passkey)]";

describe('signing in', () => {
  it('takes the steps of the manifest, and else the way that Matcha finds', async () => {
    const things = ['Mail', 'Word', 'Enter'];
    const one = world(`signIn: ${byPassword}`, things);
    expect(await one.enter()).toMatchObject({ signed_in: true });
    expect(one.done).toEqual(['type e0 ada@example.com false', 'fill e1 club', 'click e2']);
    // What is on any other site is not there for these steps.
    expect(one.runner.open).toHaveBeenCalledWith(`https://${site}/in`, {
      ...{ sites: [site], isOver: true },
    });
    expect(one.runner.signIn).not.toHaveBeenCalled();

    const other = world('', things);
    expect(await other.enter()).toMatchObject({ did: ['by itself'] });
    await expect(other.enter({ way: 'google' })).rejects.toThrow('this one has none');
  });

  it('picks the first way that the login has everything for', async () => {
    const ways = `signIn: { passkey: ${byPasskey}, mail: ${byCode}, word: ${byPassword} }`;
    const things = ['Mail', 'Word', 'Enter', 'Touch', 'Code'];
    const { enter, done } = world(ways, things);
    // The code has to come from someone.
    expect(await enter()).toMatchObject({
      ...{ signed_in: false, problem: expect.stringContaining('to ada@example.com') },
      next: 'sign-in club t1 --way mail --code <code>',
    });
    // Without anyone there, it takes one that needs nobody.
    done.length = 0;
    expect(await enter({ isAlone: true })).toMatchObject({ signed_in: true });
    expect(done).toContain('fill e1 club');
    await expect(enter({ way: 'google' })).rejects.toThrow('called "google" on club.example: pass');
    const poor = world(`signIn: { passkey: ${byPasskey} }`, things);
    await expect(poor.enter()).rejects.toThrow('It lacks passkey: passkey.');
  });

  it('says where it got stuck, and tries no other way after that', async () => {
    const { enter, runner } = world(`signIn: ${byPassword}`, ['Mail']);
    expect(await enter()).toMatchObject({
      ...{ signed_in: false, did: ['go:https://club.example/in', 'Mail'] },
      problem: 'No field here is called "Word".',
    });
    expect(runner.signIn).not.toHaveBeenCalled();
    expect(runner.signedIn).not.toHaveBeenCalled();
  });
});

describe('making an account', () => {
  const join = `[go('/join'), fill('Name', '{name}'), fill('Mail', my.email),
    fill('Word', password.new(20)), click('Join'), fill('Code', code.fromEmail()), click('Go')]`;
  const things = ['Name', 'Mail', 'Word', 'Join', 'Code', 'Go'];
  const who = ['email=ada@example.com', 'name=Ada'];

  it('keeps the password before the site gets it', async () => {
    const { join: start, done, keep } = world(`signUp: ${join}`, things, null);
    keep.mockImplementationOnce(async () => {
      expect(done).toEqual([]);
      throw new Error('The vault is full.');
    });
    await expect(start(who)).rejects.toThrow('The vault is full.');
    expect(done).toEqual([]);
  });

  it('goes on with the login of the first try, and with nobody else’s', async () => {
    const { join: start, keep } = world(`signUp: ${join}`, things);
    expect(await start(who)).toMatchObject({ next: 'sign-up club t1 --code <code>' });
    expect(keep).not.toHaveBeenCalled();
    await expect(start(['email=bob@example.com', 'name=Bob'])).rejects.toThrow(
      'club is the login of ada@example.com. Take another name for this one.',
    );
  });

  it('goes on from the field for the code', async () => {
    const { join: start, done } = world(`signUp: ${join}`, things);
    await expect(start([], { code: '123456' })).rejects.toThrow('Say in which tab');
    expect(await start([], { tab: 't1', code: '123456' })).toMatchObject({ problems: [] });
    expect(done).toEqual(['type e4 123456 false', 'click e5']);
  });
});
