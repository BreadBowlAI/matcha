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
      const response = await fetch(new URL(`/v1/${name}`, url), {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      const body = await response.json();
      const theirs = response.headers.get('matcha-version');
      const other =
        version && theirs && theirs !== version
          ? `This is Matcha ${version}, and it talks to Matcha ${theirs}.`
          : undefined;
      if (response.ok) {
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
