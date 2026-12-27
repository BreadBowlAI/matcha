import { execFile } from 'node:child_process';
import { once } from 'node:events';
import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { startTestSite, type TestSite } from '@matcha/testkit';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pack, writeScript } from '../src/pack.ts';

const realChromium = process.env.MATCHA_CHROMIUM || chromium.executablePath();

let root: string;
let server: Server;
/** Gives what is in `root`, the way GitHub does. */
let origin: string;
/** Every file that someone asked for. */
const asked: string[] = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'matcha-install-'));
  server = createServer(async (request, response) => {
    asked.push(request.url ?? '');
    const file = await readFile(join(root, request.url ?? '')).catch(() => undefined);
    response.writeHead(file ? 200 : 404).end(file);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

interface Told {
  code: number;
  out: string;
  err: string;
}

/** Someone's account on a computer. Only these folders are where a terminal looks for programs. */
class Person {
  readonly home: string;
  readonly paths: string[];

  constructor(home: string, paths = [join(home, '.local/bin')]) {
    this.home = home;
    this.paths = paths;
  }

  run(command: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<Told> {
    const { MATCHA_UNSAFE_NO_SANDBOX, TMPDIR } = process.env;
    const PATH = [...this.paths, dirname(process.execPath), '/usr/bin', '/bin'].join(':');
    return new Promise((done) => {
      const all = {
        ...{
          PATH,
          HOME: this.home,
          MATCHA_CHROMIUM: realChromium,
          MATCHA_ALLOW_PRIVATE_NETWORK: '1',
          MATCHA_NO_UPDATE_CHECK: '1',
        },
        ...(MATCHA_UNSAFE_NO_SANDBOX && { MATCHA_UNSAFE_NO_SANDBOX }),
        ...(TMPDIR && { TMPDIR }),
        ...env,
      };
      execFile(command, args, { env: all }, (error, out, err) => {
        const code = typeof error?.code === 'number' ? error.code : error ? 126 : 0;
        done({ code, out: out.trim(), err: err.trim() });
      });
    });
  }

  /** Installs what is in this folder of `root`. */
  install = (from: string, env: NodeJS.ProcessEnv = {}) =>
    this.run('sh', [join(root, from, 'install.sh')], {
      MATCHA_DOWNLOAD: `${origin}/${from}`,
      ...env,
    });
}

let count = 0;
const newPerson = async (name = 'ada') => {
  const home = join(root, `home-${++count}`, name);
  await mkdir(join(home, '.local/bin'), { recursive: true });
  return new Person(home);
};

/** A Matcha that only says which one it is, to see where things go. */
async function packToy(version: string, check = `console.log('${version} works')`) {
  const to = join(root, `toy-${version}`);
  const inside = join(root, `inside-${version}`, 'package');
  await mkdir(join(inside, 'dist'), { recursive: true });
  await mkdir(to);
  await writeFile(
    join(inside, 'dist/matcha.js'),
    `if (process.argv[2] === 'check') { ${check} }
    else console.log('${version}', process.argv.slice(2).join('|'));`,
  );
  await promisify(execFile)('tar', [
    ...['-czf', join(to, 'matcha.tgz'), '-C', dirname(inside), 'package'],
  ]);
  await writeScript(to, version);
}

describe('the install script', () => {
  beforeAll(async () => {
    await Promise.all(['1.0.0', '1.1.0', '1.2.0'].map((version) => packToy(version)));
    await packToy('9.0.0', `console.error('Do this first.'); process.exit(1)`);
  });

  it('puts the command where terminals look, also in a folder with an odd name', async () => {
    const person = await newPerson(`it's "me" $HOME`);
    const { code, out, err } = await person.install('toy-1.0.0');
    expect([code, err]).toEqual([0, '']);
    expect(out).toMatch(/^Getting Matcha 1\.0\.0\n1\.0\.0 works\n\nNow tell your agent:/);
    const said = await person.run('matcha', ['do', 'two words', '--', '$x']);
    expect(said.out).toBe('1.0.0 do|two words|--|$x');
    // The next time, the agent knows Matcha.
    const again = await person.install('toy-1.1.0');
    expect(again).toEqual({ code: 0, out: 'Getting Matcha 1.1.0\n1.1.0 works', err: '' });
  });

  it('keeps the version before the newest, because it may still be running', async () => {
    const person = await newPerson();
    for (const version of ['1.0.0', '1.1.0', '1.2.0', '1.2.0']) {
      expect((await person.install(`toy-${version}`)).code).toBe(0);
      expect((await person.run('matcha', [])).out).toBe(version);
      if (version === '1.1.0') {
        const all = await readdir(join(person.home, '.local/share/matcha'));
        expect(all.sort()).toEqual(['1.0.0', '1.1.0', 'current']);
      }
    }
    expect(await readdir(join(person.home, '.local/share/matcha'))).not.toContain('1.0.0');
  });

  it('changes nothing when what comes in is not right', async () => {
    const person = await newPerson();
    await person.install('toy-1.0.0');
    await cp(join(root, 'toy-1.1.0'), join(root, 'broken'), { recursive: true });
    await writeFile(join(root, 'broken/matcha.tgz'), 'half a file');
    const broken = await person.install('broken');
    expect([broken.code, broken.err]).toEqual([
      1,
      expect.stringMatching(/not what this script expects, so nothing was changed/),
    ]);
    const gone = await person.install('toy-1.1.0', { MATCHA_DOWNLOAD: `${origin}/nowhere` });
    expect([gone.code, gone.err]).toEqual([1, expect.stringMatching(/Could not get .*nowhere/)]);
    expect((await person.run('matcha', [])).out).toBe('1.0.0');
    const all = await readdir(join(person.home, '.local/share/matcha'));
    expect(all.sort()).toEqual(['1.0.0', 'current']);
  });

  it('replaces a link to the source, and not the file behind it', async () => {
    const person = await newPerson();
    const source = join(person.home, 'matcha.js');
    const text = await readFile(join(import.meta.dirname, '../../cli/src/matcha.js'), 'utf8');
    await writeFile(source, text);
    const command = join(person.home, '.local/bin/matcha');
    await symlink(source, command);
    expect((await person.install('toy-1.0.0')).code).toBe(0);
    expect(await readFile(source, 'utf8')).toBe(text);
    expect((await lstat(command)).isSymbolicLink()).toBe(false);
  });

  it('leaves another program with the same name alone', async () => {
    const person = await newPerson();
    const other = join(person.home, '.local/bin/matcha');
    await writeFile(other, '#!/bin/sh\necho tea\n', { mode: 0o755 });
    const { code, err } = await person.install('toy-1.0.0');
    expect([code, err]).toEqual([1, expect.stringContaining('another program called matcha')]);
    expect((await person.run('matcha', [])).out).toBe('tea');
  });

  it('goes next to Node when terminals do not look in its usual place', async () => {
    const { home } = await newPerson();
    const beside = join(home, 'versions/node/bin');
    await mkdir(beside, { recursive: true });
    await symlink(process.execPath, join(beside, 'node'));
    const person = new Person(home, [beside]);
    const { code, out } = await person.install('toy-1.0.0');
    expect([code, out]).toEqual([0, expect.not.stringContaining('export PATH')]);
    await access(join(beside, 'matcha'));
    // And when nobody may write there, it says what is left to do.
    await rm(join(beside, 'matcha'));
    await chmod(beside, 0o555);
    const second = await person.install('toy-1.0.0');
    await chmod(beside, 0o755);
    if (process.getuid?.() === 0) return; // Root may write everywhere.
    expect(second.out).toContain(`export PATH="$HOME/.local/bin:$PATH"`);
    await access(join(home, '.local/bin/matcha'));
  });

  it('only says that you get another matcha when that is another Matcha', async () => {
    const { home } = await newPerson();
    const beside = join(home, 'node/bin');
    await mkdir(beside, { recursive: true });
    await symlink(process.execPath, join(beside, 'node'));
    await new Person(home, [beside]).install('toy-1.0.0');
    // Many systems look in here from the next login on. Both commands start the same Matcha.
    const person = new Person(home, [beside, join(home, '.local/bin')]);
    expect((await person.install('toy-1.1.0')).out).not.toContain('another one');
    expect((await person.run('matcha', [])).out).toBe('1.1.0');
    await writeFile(join(beside, 'matcha'), '#!/bin/sh\necho tea\n', { mode: 0o755 });
    const { out } = await person.install('toy-1.2.0');
    expect(out).toContain(`you still get another one: ${beside}/matcha`);
  });

  it('keeps working when its Node is gone, and says so when Node is too old', async () => {
    const { home } = await newPerson();
    const first = join(home, 'first');
    await mkdir(first);
    // The real file has to go, and not only a link to it.
    await cp(process.execPath, join(first, 'node'));
    const person = new Person(home, [first, join(home, '.local/bin')]);
    expect((await person.install('toy-1.0.0')).code).toBe(0);
    expect(await readFile(join(home, '.local/bin/matcha'), 'utf8')).toContain(`${first}/node`);
    const old = `#!/bin/sh\n[ "$1" = --version ] && echo v18.20.0\nexit 1\n`;
    await rm(join(first, 'node'));
    expect((await person.run('matcha', ['status'])).out).toBe('1.0.0 status');
    await writeFile(join(first, 'node'), old, { mode: 0o755 });
    const { code, err } = await person.install('toy-1.1.0');
    expect([code, err]).toEqual([
      1,
      expect.stringMatching(/^Matcha needs Node 22\.18 or newer, and this is v18\.20\.0\./),
    ]);
  });

  it('says what is left when the browser does not start', async () => {
    const person = await newPerson();
    const { code, out, err } = await person.install('toy-9.0.0');
    expect(code).toBe(1);
    expect(err).toMatch(/^Do this first\.\n\nMatcha is installed, but .*type: matcha check$/);
    expect(out).not.toContain('Now tell your agent');
    expect((await person.run('matcha', ['status'])).out).toBe('9.0.0 status');
  });
});

describe('the real Matcha, installed', () => {
  let person: Person;
  let site: TestSite;
  let version: string;

  beforeAll(async () => {
    [person, site, { version }] = await Promise.all([
      newPerson(),
      startTestSite(),
      pack(join(root, 'real')),
    ]);
    const { code, out, err } = await person.install('real');
    expect([code, err]).toEqual([0, '']);
    expect(out).toContain(`Matcha ${version} works.`);
  });
  afterAll(async () => {
    await person?.run('matcha', ['stop']);
    await site?.close();
  });
  const matcha = async (...args: string[]) => {
    const { code, out, err } = await person.run('matcha', args);
    expect([code, err], args.join(' ')).toEqual([0, '']);
    return out;
  };

  it('opens pages, and has its guide and its site maps', async () => {
    expect(await matcha('--version')).toBe(version);
    expect(await matcha('docs')).toContain('# Matcha');
    expect(await matcha('open', site.origin)).toMatch(/^t1 /);
    expect(await matcha('map', 'github.com')).toMatch(/issue/);
  });

  it('gets its browser with the first command that needs it', async () => {
    await matcha('stop');
    // What Playwright's program does, without the internet: the real browser under another name.
    const inside = join(
      person.home,
      '.local/share/matcha',
      version,
      'node_modules/playwright-core',
    );
    await writeFile(
      join(inside, 'cli.js'),
      `const { mkdirSync, symlinkSync, writeFileSync } = require('node:fs');
      const { browsers } = require('./browsers.json');
      const { revision } = browsers.find(({ name }) => name === 'chromium');
      const [, folder, first] = /^(.*-\\d+)[\\\\/]([^\\\\/]+)/.exec(process.env.REAL_CHROMIUM);
      const at = process.env.PLAYWRIGHT_BROWSERS_PATH + '/chromium-' + revision;
      console.log('Downloading Chromium\\n|■■  |  50% of 164.7 MiB');
      setTimeout(() => {
        mkdirSync(at, { recursive: true });
        symlinkSync(folder + '/' + first, at + '/' + first);
        writeFileSync(at + '/INSTALLATION_COMPLETE', '');
      }, 1500);`,
    );
    const env = { MATCHA_CHROMIUM: '', REAL_CHROMIUM: realChromium };
    const [first, second] = await Promise.all([
      person.run('matcha', ['open', site.origin], env),
      person.run('matcha', ['open', `${site.origin}/list`], env),
    ]);
    for (const { code, out, err } of [first, second]) {
      expect([code, err]).toEqual([0, expect.stringMatching(/^! Getting Chromium, the browser\./)]);
      expect(out).toMatch(/^t\d+ /);
    }
    // Once it is here, nothing waits for it any more.
    const from = Date.now();
    const check = await person.run('matcha', ['check'], env);
    expect(check).toEqual({ code: 0, out: `Matcha ${version} works.`, err: '' });
    expect(Date.now() - from).toBeLessThan(60_000);
    // It is only said while it is so.
    await expect.poll(async () => (await person.run('matcha', ['status'], env)).err).toBe('');
    const folder = process.platform === 'darwin' ? 'Library/Caches/matcha' : '.cache/matcha';
    expect(await readdir(join(person.home, folder))).toEqual([
      expect.stringMatching(/^chromium-\d+$/),
    ]);
  });

  describe('when there may be a newer one', () => {
    const scripts = () => asked.filter((path) => path.endsWith('/install.sh')).length;
    const newer = () => ({ MATCHA_DOWNLOAD: `${origin}/toy-99.0.0` });

    beforeAll(() => Promise.all(['0.0.1', '99.0.0'].map((one) => packToy(one))));

    it('says so once a day, and never in data', async () => {
      const env = { ...newer(), MATCHA_NO_UPDATE_CHECK: '' };
      const start = async (more: NodeJS.ProcessEnv = {}) => {
        await person.run('matcha', ['stop']);
        await person.run('matcha', ['open', site.origin], { ...env, ...more });
      };
      const status = async (...more: string[]) =>
        (await person.run('matcha', ['status', ...more], env)).err;
      const before = scripts();
      await start({ MATCHA_NO_UPDATE_CHECK: '1' });
      expect([await status(), scripts() - before]).toEqual(['', 0]);

      await start();
      const log = join(person.home, '.matcha/matcha.log');
      const line = 'Matcha 99.0.0 is out. A person can get it with: matcha update';
      await expect.poll(() => readFile(log, 'utf8')).toContain(line);
      expect(await status('--json')).toBe('');
      expect(await status()).toBe(`! ${line}`);
      expect(await status()).toBe('');

      await start();
      expect([await status(), scripts() - before]).toEqual(['', 1]);
    });

    it('changes nothing when this is the newest, or when it cannot get another', async () => {
      const update = (from: string) =>
        person.run('matcha', ['update'], { MATCHA_DOWNLOAD: `${origin}/${from}` });
      const same = { code: 0, out: `Matcha ${version} is the newest.`, err: '' };
      expect(await update('real')).toEqual(same);
      expect(await update('toy-0.0.1')).toEqual(same);
      const gone = await update('nowhere');
      expect([gone.code, gone.err]).toEqual([
        1,
        expect.stringMatching(/^Could not ask what .* Nothing was changed\.\ncurl: .*404/),
      ]);
      await cp(join(root, 'toy-99.0.0'), join(root, 'half'), { recursive: true });
      await writeFile(join(root, 'half/matcha.tgz'), 'half a file');
      const half = await update('half');
      expect([half.code, half.err]).toEqual([
        1,
        expect.stringMatching(/so nothing was changed.*\nCould not switch to Matcha 99\.0\.0\./),
      ]);
      expect(await matcha('--version')).toBe(version);
      expect(await matcha('status')).toContain(site.origin);
    });

    it('gets it with one command, and stops the old one', async () => {
      // This one is too old for Matcha, and comes first.
      const old = join(person.home, 'old');
      await mkdir(old);
      await writeFile(join(old, 'node'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const now = new Person(person.home, [old, ...person.paths]);
      expect(await now.run('matcha', ['update'], newer())).toEqual({
        code: 0,
        out: [
          ...['Getting Matcha 99.0.0', '99.0.0 works'],
          'You have Matcha 99.0.0 now. Your tabs and logins are still there.',
        ].join('\n'),
        err: '',
      });
      expect(await matcha('status')).toBe('99.0.0 status');
      await expect(access(join(person.home, '.matcha/here.json'))).rejects.toThrow();
    });
  });
});
