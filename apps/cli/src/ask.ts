import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { MatchaError } from '@matcha/protocol';

/** Asks for something private without showing it. Reads one line when input is piped in. */
export async function askHidden(question: string): Promise<string> {
  process.stderr.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = process.stdin.isTTY;
  const lines = createInterface({ input: process.stdin, output: silent, terminal });
  try {
    for await (const line of lines) return line;
    throw new MatchaError('BAD_INPUT', 'Nothing was typed.');
  } finally {
    lines.close();
    if (terminal) process.stderr.write('\n');
  }
}

export const askPassphrase = async () =>
  process.env.MATCHA_PASSPHRASE ?? askHidden('Vault passphrase: ');
