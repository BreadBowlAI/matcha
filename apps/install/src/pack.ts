import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { rolldown } from 'rolldown';

const root = resolve(import.meta.dirname, '../../..');
const cli = join(root, 'apps/cli');
/** Playwright reads files that are next to it, so it goes along as it is. */
const PLAYWRIGHT = 'playwright-core';

/**
 * Writes what people install to this folder: `matcha.tgz` with all of Matcha in it, and `install.sh`,
 * which gets that file and puts it in place.
 */
export async function pack(to: string): Promise<{ version: string }> {
  const { version, license } = JSON.parse(await read(cli, 'package.json'));
  const { engines } = JSON.parse(await read(root, 'package.json'));
  const temp = await mkdtemp(join(tmpdir(), 'matcha-pack-'));
  // The name that every package has inside its file.
  const inside = join(temp, 'package');
  try {
    const licences = await bundle(join(inside, 'dist'));
    const playwright = await realpath(join(import.meta.dirname, '../node_modules', PLAYWRIGHT));
    await Promise.all([
      cp(join(cli, 'guide.md'), join(inside, 'guide.md')),
      cp(join(root, 'maps'), join(inside, 'maps'), { recursive: true }),
      cp(join(root, 'LICENSE'), join(inside, 'LICENSE')),
      writeFile(join(inside, 'LICENSES-OF-OTHERS.txt'), licences),
      cp(playwright, join(inside, 'node_modules', PLAYWRIGHT), {
        recursive: true,
        // Links from pnpm to its own programs.
        filter: (path) => path !== join(playwright, 'node_modules'),
      }),
    ]);
    const { version: driven } = JSON.parse(await read(playwright, 'package.json'));
    const about = {
      ...{ name: 'matcha', version, license, private: true, type: 'module', engines },
      description: 'A web browser that agents drive with commands.',
      bin: { matcha: './dist/matcha.js' },
      dependencies: { [PLAYWRIGHT]: driven },
      bundleDependencies: [PLAYWRIGHT],
    };
    await writeFile(join(inside, 'package.json'), `${JSON.stringify(about, null, 2)}\n`);
    await mkdir(to, { recursive: true });
    const file = join(to, 'matcha.tgz');
    // Without this, a Mac puts files of its own in there.
    const env = { ...process.env, COPYFILE_DISABLE: '1' };
    await promisify(execFile)('tar', ['-czf', file, '-C', temp, 'package'], { env });
    await writeScript(to, version);
    return { version };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** The script only takes the `matcha.tgz` that is next to it now. */
export async function writeScript(to: string, version: string): Promise<void> {
  const sum = createHash('sha256').update(await readFile(join(to, 'matcha.tgz')));
  const script = (await read(import.meta.dirname, 'install.sh'))
    .replaceAll('{{version}}', version)
    .replace('{{sum}}', sum.digest('hex'));
  await writeFile(join(to, 'install.sh'), script, { mode: 0o755 });
}

const read = (...path: string[]) => readFile(join(...path), 'utf8');

/** Puts the command and all it needs in a few files. Gives the licences of what others wrote. */
async function bundle(dir: string): Promise<string> {
  const from = await rolldown({
    input: join(cli, 'src/matcha.js'),
    platform: 'node',
    external: [PLAYWRIGHT],
  });
  const { output } = await from.write({ dir, format: 'esm', chunkFileNames: '[name].js' });
  await from.close();
  await chmod(join(dir, 'matcha.js'), 0o755);
  const modules = output.flatMap((one) => (one.type === 'chunk' ? one.moduleIds : []));
  const packages = new Set(modules.flatMap((path) => IN_PACKAGE.exec(path)?.[1] ?? []));
  const texts = await Promise.all([...packages].sort().map(licenceOf));
  return texts.join(`\n${'='.repeat(80)}\n\n`);
}

const IN_PACKAGE = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//;

/** Most licences want their text to go wherever the code goes. */
async function licenceOf(folder: string): Promise<string> {
  const { name, version, license } = JSON.parse(await read(folder, 'package.json'));
  const files = (await readdir(folder)).filter((file) => /^(licen[cs]e|notice)/i.test(file));
  if (files.length === 0) throw new Error(`${name} has no licence in it.`);
  const texts = await Promise.all(files.map((file) => read(folder, file)));
  return `${name} ${version} (${license})\n\n${texts.join('\n\n').trim()}\n`;
}

if (import.meta.main) {
  const to = resolve(process.argv[2] ?? join(import.meta.dirname, '../dist'));
  const { version } = await pack(to);
  console.log(`Matcha ${version} is in ${to}`);
}
