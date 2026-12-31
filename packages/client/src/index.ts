import { request as overHttp } from 'node:http';
import { request as overHttps } from 'node:https';
import {
  type ErrorCode,
  MatchaError,
  type OperationName,
  type OutputOf,
  operations,
  type RequestOf,
} from '@matcha/protocol';

export { MatchaError } from '@matcha/protocol';

export interface MatchaClient {
  call<N extends OperationName>(name: N, request: RequestOf<N>): Promise<OutputOf<N>>;
}

export interface Connection {
  url: string;
  key: string;
  /** Yours. When something goes wrong because the Matcha there is another one, it says so. */
  version?: string;
}

/** `await connect({ url, key }).call('look', { tab: 't1' })` */
export function connect({ url, key, version }: Connection): MatchaClient {
  return {
    async call<N extends OperationName>(name: N, request: RequestOf<N>) {
      const to = new URL(`/v1/${name}`, url);
      const { isOk, body, theirs } = await post(to, key, JSON.stringify(request));
      const other =
        version && theirs && theirs !== version
          ? `This is Matcha ${version}, and it talks to Matcha ${theirs}.`
          : undefined;
      if (isOk) {
        if (other && !operations[name].output.safeParse(body).success) {
          throw new MatchaError(
            'NOT_SUPPORTED',
            `The answer is not one that this can read. ${other}`,
          );
        }
        return body as OutputOf<N>;
      }
      const { code, message, next } = (
        body as { error: { code: ErrorCode; message: string; next?: string } }
      ).error;
      // A command or a field that one of them does not have.
      const isPuzzled = code === 'BAD_INPUT' || code === 'NOT_FOUND';
      throw new MatchaError(code, other && isPuzzled ? `${message}\n${other}` : message, { next });
    },
  };
}

interface Answer {
  isOk: boolean;
  body: unknown;
  /** The version of the Matcha there. */
  theirs: string | undefined;
}

/**
 * A long table takes as long as it takes. `fetch` gives up after five minutes without an answer, and then
 * nobody knows what was done, while Matcha goes on with it.
 */
function post(to: URL, key: string, text: string): Promise<Answer> {
  const { promise, resolve, reject } = Promise.withResolvers<Answer>();
  const headers = {
    ...{ authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    'content-length': Buffer.byteLength(text),
  };
  const ask = to.protocol === 'https:' ? overHttps : overHttp;
  const sent = ask(to, { method: 'POST', headers }, async (response) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of response) chunks.push(chunk);
      const { statusCode = 0, headers } = response;
      resolve({
        isOk: statusCode >= 200 && statusCode < 300,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        theirs: headers['matcha-version']?.toString(),
      });
    } catch (error) {
      reject(error);
    }
  });
  sent.on('error', reject);
  sent.end(text);
  return promise;
}
