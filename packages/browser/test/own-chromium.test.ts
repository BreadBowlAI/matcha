import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { explain, type Machine } from '../src/explain.ts';
import { fromPlaywright, OwnChromium, type Source } from '../src/own-chromium.ts';

/** Something that comes when we say so. */
function slowSource() {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const asked: ((far: string) => void)[] = [];
  let path: string | undefined;
  const source: Source = {
    find: () => path,
    get: (tell) => {
      asked.push(tell);
      return promise;
    },
  };
  const arrive = () => {
    path = '/here/chrome';
    resolve();
  };
  return { source, asked, arrive, fail: reject };
}

test('Chromium comes once for everyone who waits for it', async () => {
  const { source, asked, arrive } = slowSource();
  const own = new OwnChromium(source);
  expect(own.isHere).toBe(false);
  const all = [own.path(), own.get(), own.path()];
  arrive();
  expect(await Promise.all(all)).toEqual(['/here/chrome', undefined, '/here/chrome']);
  expect(asked).toHaveLength(1);
  // It is here now, so nothing is asked for any more.
  expect([own.isHere, await own.path()]).toEqual([true, '/here/chrome']);
  expect(asked).toHaveLength(1);
});

test('a command that waited long enough hears how far it is', async () => {
  const { source, asked, arrive } = slowSource();
  const own = new OwnChromium(source);
  const first = own.path(50);
  asked[0]?.('40% of 164.7 MiB');
  await expect(first).rejects.toMatchObject({
    code: 'ENV_BUSY',
    message: expect.stringContaining('has 40% of 164.7 MiB'),
  });
  // It went on in the meantime.
  const second = own.path();
  arrive();
  expect(await second).toBe('/here/chrome');
  expect(asked).toHaveLength(1);
});

test('when it did not come, the next command tries again', async () => {
  let tries = 0;
  const own = new OwnChromium({
    find: () => (tries > 1 ? '/here/chrome' : undefined),
    get: async () => {
      if (++tries === 1) throw new Error('No network.');
    },
  });
  await expect(own.path()).rejects.toThrow('No network.');
  expect(await own.path()).toBe('/here/chrome');
});

/** What Playwright would find, a folder of our own, and a program that acts like Playwright's. */
async function inPlaces(
  program: string,
  work: (source: Source, places: { shared: string; folder: string }) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), 'matcha-own-'));
  const [shared, folder, file] = ['shared', 'ours', 'gets.mjs'].map((name) => join(root, name));
  if (!shared || !folder || !file) throw new Error('unreachable');
  await writeFile(file, program);
  const usual = join(shared, 'chromium-1260', 'chrome-linux64', 'chrome');
  await work(fromPlaywright({ program: file, folder, usual }), { shared, folder }).finally(() =>
    rm(root, { recursive: true, force: true }),
  );
}

test('it goes in a folder of our own, and says how far it is', () =>
  inPlaces(
    `import { mkdirSync, writeFileSync } from 'node:fs';
    if (process.argv.slice(2).join(' ') !== 'install --no-shell chromium') process.exit(9);
    console.log('Downloading Chrome for Testing 143.0 from https://example.com/chrome.zip');
    console.log('|■■■■    |  50% of 164.7 MiB');
    console.log('|■■■■■■■■| 100% of 164.7 MiB');
    console.log('Downloading FFmpeg from https://example.com/ffmpeg.zip');
    console.log('|■       |  10% of 2.3 MiB');
    const at = process.env.PLAYWRIGHT_BROWSERS_PATH + '/chromium-1260';
    mkdirSync(at, { recursive: true });
    writeFileSync(at + '/INSTALLATION_COMPLETE', '');`,
    async (source, { folder }) => {
      const said: string[] = [];
      expect(source.find()).toBeUndefined();
      await source.get((far) => said.push(far));
      expect(source.find()).toBe(join(folder, 'chromium-1260', 'chrome-linux64', 'chrome'));
      expect(said.at(-1)).toBe('100% of 164.7 MiB');
    },
  ));

test('the one that Playwright has already is good too, once all of it is there', () =>
  inPlaces('', async (source, { shared }) => {
    const at = join(shared, 'chromium-1260');
    await mkdir(join(at, 'chrome-linux64'), { recursive: true });
    expect(source.find()).toBeUndefined();
    await writeFile(join(at, 'INSTALLATION_COMPLETE'), '');
    expect(source.find()).toBe(join(at, 'chrome-linux64', 'chrome'));
  }));

test('when it can not come, the reason is said', () =>
  inPlaces(
    `console.log('Downloading Chrome for Testing 143.0 from https://example.com/chrome.zip');
    console.error('Error: getaddrinfo ENOTFOUND example.com');
    console.log('Failed to install browsers\\nError: Failed to download Chrome, caused by\\nError: Download failure, code=1');
    process.exit(1);`,
    async (source) => {
      await expect(source.get(() => {})).rejects.toThrow(
        /did not come in: getaddrinfo ENOTFOUND example\.com\. Try again, or set MATCHA_CHROMIUM/,
      );
    },
  ));

const plain: Machine = { isContainer: false, isRoot: false, wantsProfile: false };
const blocked = 'launch: Chromium sandboxing failed!\n<launching> /x/chrome --no-sandbox';
const path = '/home/ada/.cache/matcha/chromium-1260/chrome-linux64/chrome';

test('Ubuntu gets one line that allows the sandbox, also for later versions', () => {
  const says = explain(blocked, path, { ...plain, wantsProfile: true });
  expect(says).toContain(
    `profile matcha-chromium "/home/ada/.cache/matcha/chromium-*/chrome-linux*/chrome" flags=(unconfined) { userns, }' | sudo tee /etc/apparmor.d/matcha-chromium && sudo apparmor_parser -r`,
  );
  // Nothing in the name of a folder may end up as a command.
  for (const odd of ["/home/a'da/chrome", '/home/$(id)/chrome', '/home/a"b/chrome']) {
    const other = explain(blocked, odd, { ...plain, wantsProfile: true });
    expect(other, odd).toMatch(/blocked on this machine.*08-security\.md/);
    expect(other, odd).not.toContain('sudo');
  }
});

test('in a container and for root, the sandbox needs something else', () => {
  const both = { ...plain, isRoot: true, wantsProfile: true };
  expect(explain(blocked, path, { ...both, isContainer: true })).toMatch(
    /container.*MATCHA_UNSAFE_NO_SANDBOX=1/,
  );
  expect(explain(blocked, path, both)).toMatch(/as root.*normal user/);
  expect(explain(blocked, path, plain)).toMatch(/blocked on this machine/);
});

test('says which library is missing, and how to get it', () => {
  const missing =
    'launch: closed\n[pid=7][err] /x/chrome: error while loading shared libraries: libnspr4.so: cannot open';
  expect(explain(missing, path, plain)).toMatch(
    /: libnspr4\.so\. .*\n\n {2}sudo ".*node" ".*cli\.js" install-deps chromium/,
  );
  expect(explain(missing, path, { ...plain, isRoot: true })).not.toContain('sudo');
  expect(explain('spawn /x/chrome ENOENT', '/x/chrome', plain)).toBe(
    'There is no Chromium at /x/chrome.',
  );
  // Like on Alpine. This file is there, so what is missing is something that it needs.
  expect(explain('spawn ENOENT', import.meta.filename, plain)).toMatch(
    /^This system can not run .*MATCHA_CHROMIUM/,
  );
  expect(explain('launch: closed\n[pid=7][err] Out of memory', path, plain)).toBe(
    'Chromium did not start. It said: Out of memory',
  );
});
