import { readFileSync } from 'node:fs';
import { connect } from '@matcha/client';
import { exec } from './exec.ts';
import { carry } from './files.ts';
import { version } from './places.js';
import { prepare, reach } from './reach.ts';
import { failed, run, type Said } from './run.ts';
import { setup } from './setup.ts';
import { UsageError } from './words.ts';

/** Everything that matcha.js could not leave to a Matcha that was running already. */
export async function main(words: string[], input?: string): Promise<Said> {
  /** "all" has many lines, and they need the same Matcha. */
  let there: ReturnType<typeof reach> | undefined;
  const said = await run(words, {
    env: process.env.MATCHA_ENV,
    input,
    read,
    carry,
    call: async (name, request) => {
      there ??= reach();
      return connect({ ...(await there), version }).call(name, request);
    },
  });
  const [first = '', ...rest] = words;
  // An agent reads the guide before its first command. By then everything can be running.
  if (first === 'docs') await prepare();
  if (said) return said;
  try {
    if (first === 'exec') return { code: await exec(rest) };
    await setup[first]?.(rest);
    return { code: 0 };
  } catch (error) {
    return failed(error);
  }
}

function read(file?: string): string {
  try {
    return readFileSync(file ?? 0, 'utf8');
  } catch (error) {
    throw new UsageError(`Could not read ${file ?? 'standard input'}: ${(error as Error).message}`);
  }
}
