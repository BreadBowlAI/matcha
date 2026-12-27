import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startTestSite, type TestSite } from '@matcha/testkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const main = process.env.MATCHA_COMMAND || resolve(import.meta.dirname, '../src/matcha.js');
const ada = 'ada@example.com';
/** For steps that have nothing to wait for. */
const briefly = ['--seconds', '1'];

/** Making accounts and signing in, the way that a manifest says. With the real thing. */
describe('accounts', () => {
  let home: string;
  let site: TestSite;
  /** The one that vouches for people. */
  let ids: TestSite;
  /** Everything the agent was ever told. */
  let heard = '';

  const run = (args: string[], input = '') =>
    new Promise<{ code: number; out: string; err: string }>((done) => {
      const env = { ...process.env, MATCHA_HOME: home, MATCHA_ALLOW_PRIVATE_NETWORK: '1' };
      const child = execFile(main, args, { env }, (error, out, err) => {
        heard += out + err;
        done({ code: Number(error?.code ?? 0), out: out.trim(), err: err.trim() });
      });
      child.stdin?.end(input);
    });
  const matcha = async (...args: string[]) => {
    const { out, err } = await run(args);
    expect(err, args.join(' ')).toBe('');
    return out;
  };
  const write = async (words: string, what: string, name = site.host) => {
    const code = `import { ${words}, site } from 'matcha';\nexport default site('${name}', { ${what} });`;
    const written = await run(['manifest', 'set', '-'], code);
    expect(written).toMatchObject({ code: 0, err: '' });
    return written.out;
  };
  const tabOf = (said: string) => /^(t\d+)(?: in \w+)? {2}/m.exec(said)?.[1] ?? `no tab in ${said}`;

  const join_ = `signUp: [
    go('/club/join'), fill('Full name', '{name}'), fill('Email', my.email), click('Continue'),
    fill('Create a password', password.new(16)), fill('Repeat it', my.password),
    click('Create account'),
    fill('Verification code', code.fromEmail()), click('Verify'), see('Hello'),
  ]`;
  const enter = `signIn: [
    go('/club/enter'), fill('House', 'Green'), fill('Member', my.email),
    fill('Secret word', my.password), click('Enter'),
    maybe(fill('Door code', code.fromEmail()), click('Open the door')), see('Hello'),
  ]`;
  const words = 'click, code, fill, go, maybe, my, password, see';

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'matcha-accounts-'));
    [site, ids] = await Promise.all([startTestSite(), startTestSite()]);
  });
  afterAll(async () => {
    await run(['stop']);
    await Promise.all([site?.close(), ids?.close()]);
    if (home) await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });

  it('does not guess how to make one', async () => {
    const { code, err } = await run(['sign-up', 'club', site.host, `email=${ada}`]);
    expect(code).not.toBe(0);
    expect(err).toContain(`Nobody wrote down yet how to make an account on ${site.host}`);
    expect(err).toContain('matcha docs sign-up');
    expect(site.seen).toEqual([]);
  });

  it('makes one, stops for the code, and goes on with it', async () => {
    expect(await write(words, `${join_}, ${enter}`)).toContain(
      `matcha sign-up <new login> ${site.host} email=… name=…`,
    );
    const missing = await run(['sign-up', 'club', site.host, `email=${ada}`]);
    expect(missing.err).toContain('club needs name');
    expect(site.seen).toEqual([]);

    const begun = await matcha('sign-up', 'club', site.host, `email=${ada}`, 'name=Ada Lovelace');
    const tab = tabOf(begun);
    expect(begun).toContain(`Login club: password, for ${site.host}. It is in the vault.`);
    expect(begun).toContain(
      '/club/join, Full name, Email, Continue, Create a password, Repeat it, Create account.',
    );
    expect(begun).toContain(`the code that it sent in an email to ${ada}`);
    expect(begun).toContain(`matcha sign-up club ${tab} --code <code>`);

    const wrong = await matcha('sign-up', 'club', tab, '--code', '000000', ...briefly);
    expect(wrong).toContain('That is not the code');
    expect(wrong).toContain('"Hello" did not show up');
    // Most say the same line again, and only add the code.
    const again = ['sign-up', 'club', tab, `email=${ada}`, 'name=Ada Lovelace', '--code'];
    const done = await matcha(...again, site.club.mailed.at(-1) ?? '');
    expect(done).toContain('Did: Verification code, Verify, see:Hello.');
    expect(done).toContain(`Hello ${ada}`);
    // Sixteen letters, and nobody was told any of them.
    const made = site.club.members.get(ada) ?? '';
    expect(made).toHaveLength(16);
    expect(heard).not.toContain(made);
    expect(await matcha('secrets')).toContain(`user name: ${ada}`);
  });

  it('says when the site wants something else than the next step', async () => {
    const said = await matcha(
      ...['sign-up', 'club', site.host, `email=${ada}`, 'name=Ada', ...briefly],
    );
    expect(said).toContain('No field here is called "Create a password".');
    expect(said).toContain('There is an account for this email.');
    // What is left can be done by hand, and still nobody sees the password.
    expect(said).toContain('"Create a password=[secret: club]"');
    const other = await run(['sign-up', 'club', site.host, 'email=bob@example.com', 'name=Bob']);
    expect(other.err).toContain(`club is the login of ${ada}. Take another name for this one.`);
  });

  it('signs in with steps that no page explains', async () => {
    await matcha('env', 'new', 'fresh', '--secret', 'club');
    const inFresh = ['--env', 'fresh'];
    const done = await matcha('sign-in', 'club', ...inFresh);
    expect(done).toContain(
      'House, Member, Secret word, Enter and Door code and Open the door (not needed).',
    );
    expect(done).toContain(`Hello ${ada}`);
  });

  it('asks for the code of today only when the site wants one', async () => {
    site.club.isCareful = true;
    await matcha('env', 'new', 'careful', '--secret', 'club');
    const inCareful = ['--env', 'careful'];
    // A script must not go on as if it was in, and whoever reads the log should see it too.
    const { code: ended, out: begun } = await run(['sign-in', 'club', ...inCareful]);
    expect(ended).toBe(1);
    expect(begun).toContain('Not signed in.');
    expect(await matcha('log', '--env', 'careful')).toContain(
      'sign-in club in careful -> NOT_DONE',
    );
    const tab = tabOf(begun);
    expect(begun).toContain(`matcha sign-in club ${tab} --code <code> --env careful`);
    const code = site.club.mailed.at(-1) ?? '';
    const done = await matcha('sign-in', 'club', tab, '--code', code, ...inCareful);
    expect(done).toContain('Signed in with Door code and Open the door.');
    site.club.isCareful = false;
  });

  it('takes what is not the same for everyone as a blank', async () => {
    const said = await write(
      words,
      `
      // House is the one on your card.
      ${enter.replace("'Green'", "'{house}'")}`,
    );
    const lines = said.split('\n').map((line) => line.trim());
    expect(lines).toContain(`matcha sign-in <login for ${site.host}> house=…`);
    expect(lines).toContain('House is the one on your card.');
    // The guide tells the next one, who has not read the manifest.
    expect(await matcha('docs')).toContain(`matcha sign-in <login for ${site.host}> house=…`);

    await matcha('env', 'new', 'houses', '--secret', 'club');
    const inHouses = ['--env', 'houses'];
    const before = site.seen.length;
    const { err } = await run(['sign-in', 'club', ...inHouses]);
    expect(err).toContain('club needs house: matcha sign-in club house=…\nHouse is the one on');
    expect(site.seen).toHaveLength(before);
    expect(await matcha('sign-in', 'club', 'house=Green', ...inHouses)).toContain(`Hello ${ada}`);
  });

  it('says first what the site says about it', async () => {
    const { code, out } = await run(['sign-in', 'club', 'house=Blue', '--env', 'houses']);
    expect(code).toBe(1);
    expect(out).toContain(
      '! The page says: "The secret word is wrong." ("Door code" did not show up, and nor did "see:Hello".) Do not keep trying the same: sites lock accounts for that.',
    );
    expect(out).not.toContain('Next:');
  }, 30_000);

  it('says which field nobody wrote down', async () => {
    site.club.isCareful = true;
    await write(words.replace('maybe, ', ''), enter.replace(/maybe\(.*\), see/, 'see'));
    await matcha('env', 'new', 'changed', '--secret', 'club');
    const { code, out } = await run(['sign-in', 'club', '--env', 'changed']);
    site.club.isCareful = false;
    expect(code).toBe(1);
    expect(out).toContain(
      '"Hello" did not show up. No step is about "Door code", and that is a field here.',
    );
    await write(words, `${join_}, ${enter}`);
  }, 30_000);

  it('puts a secret in with "do", but only by itself', async () => {
    const opened = await matcha('open', `${site.origin}/club/enter`);
    const tab = tabOf(opened);
    // Nothing here says that this is for signing in. But it wants a password, and there is one.
    expect(opened).toContain(`You have a login for this page: matcha sign-in club ${tab}`);
    const steps = ['House=Green', `Member=${ada}`, 'Secret word=[secret: club]', 'Enter'];
    expect(await matcha('do', tab, ...steps, 'see:Hello')).toContain(`Hello ${ada}`);
    const { err } = await run(['do', tab, 'Member=me [secret: club]']);
    expect(err).toContain('A secret goes in a field by itself');
  });

  it('makes an account with a passkey, and signs in with it', async () => {
    const { host } = new URL(site.named);
    await write(
      'click, go, my, passkey, see',
      `signUp: [go('/passkeys'), click('Make a passkey', passkey.new()), see('Passkey added')],
       signIn: [go('/passkeys'), click('Sign in with a passkey', my.passkey)]`,
      host,
    );
    const made = await matcha('sign-up', 'touch', site.named);
    expect(made).toContain(`Login touch: passkey, for ${host}. It is in the vault.`);
    const done = await matcha('sign-in', 'touch');
    expect(done).toContain('Sign in with a passkey.');
    expect(done).toContain('Welcome back');
  });

  it.each([
    ['in the same tab', "click('Continue with Ids')"],
    ['in a window of its own', "click('Ids in a window')"],
  ])('lets another site vouch for someone, %s', async (_, press) => {
    const steps = `[go('/club/join?ids=${ids.origin}'), ${press}, via('${ids.host}'), see('Hello')]`;
    await write(
      `${words}, via`,
      `signUp: { email: [go('/club/join'), fill('Email', my.email)], ids: ${steps} }, signIn: { email: ${enter.slice(8)}, ids: ${steps} }`,
    );
    const which = await run(['sign-up', 'vouched', site.host]);
    expect(which.err).toContain(`There are 2 ways to make an account on ${site.host}. Pick one:`);
    expect(which.err).toContain(`matcha sign-up vouched ${site.host} --way ids`);
    const name = press.includes('window') ? 'window' : 'vouched';
    await matcha('env', 'new', name);
    const begun = await matcha(
      ...['sign-up', name, site.host, '--way', 'ids', '--seconds', '1', '--env', name],
    );
    // What it may tell about someone is for that person to say.
    expect(begun).toContain(`${ids.host} wants something first`);
    expect(begun).toContain('The club wants to know your name');
    const tab = tabOf(begun);
    await matcha('do', tab, 'Allow', '--env', name);
    const again = await matcha(
      ...['sign-up', name, site.host, '--way', 'ids', '--seconds', '4', '--env', name],
    );
    expect(again).toContain(`via:${ids.host}, see:Hello.`);
    // It has no password, so there is only one way for it.
    expect(await matcha('sign-in', name, '--env', name)).toContain('Signed in with');
  });
});
