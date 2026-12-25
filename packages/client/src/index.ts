import {
  type ErrorCode,
  MatchaError,
  type OperationName,
  type OutputOf,
  type RequestOf,
} from '@matcha/protocol';

export { MatchaError } from '@matcha/protocol';

export interface MatchaClient {
  call<N extends OperationName>(name: N, request: RequestOf<N>): Promise<OutputOf<N>>;
}

/** `await connect({ url, key }).call('look', { tab: 't1' })` */
export function connect({ url, key }: { url: string; key: string }): MatchaClient {
  return {
    async call<N extends OperationName>(name: N, request: RequestOf<N>) {
      const response = await fetch(new URL(`/v1/${name}`, url), {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(request),
      });
      const body = await response.json();
      if (response.ok) return body as OutputOf<N>;
      const { code, message, next } = (
        body as { error: { code: ErrorCode; message: string; next?: string } }
      ).error;
      throw new MatchaError(code, message, { next });
    },
  };
}
