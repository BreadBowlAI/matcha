import {
  createServer,
  type IncomingMessage,
  type Server as NodeServer,
  type ServerResponse,
} from 'node:http';
import type { Access, Matcha } from '@matcha/core';
import { type ErrorCode, MatchaError } from '@matcha/protocol';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpServer, problem } from './mcp.ts';

const BIGGEST_REQUEST = 1_000_000;

const statuses: Record<ErrorCode, number> = {
  BAD_INPUT: 400,
  NOT_ALLOWED: 403,
  NEEDS_APPROVAL: 403,
  NOT_FOUND: 404,
  ENV_BUSY: 409,
  REF_STALE: 409,
  LOGIN_EXPIRED: 409,
  SITE_CHANGED: 502,
  NOT_SUPPORTED: 501,
  INTERNAL: 500,
};

export interface ServerOptions {
  matcha: Matcha;
  access: Access;
  /** Names this server answers to, besides this machine. Stops other websites reaching it. */
  hosts?: string[];
}

/**
 * POST /v1/<call>   plain JSON
 * POST /mcp         the same calls for MCP clients
 * GET  /health
 */
export function matchaServer({ matcha, access, hosts = [] }: ServerOptions): NodeServer {
  const allowed = new Set(['localhost', '127.0.0.1', '[::1]', ...hosts]);

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const host = (request.headers.host ?? '').replace(/:\d+$/, '');
    // A website open in the owner's own browser could try to call us. Turn both tricks away.
    if (!allowed.has(host) || request.headers.origin !== undefined) {
      return send(response, 403, problem(new MatchaError('NOT_ALLOWED', 'Unknown caller.')));
    }
    const path = (request.url ?? '').split('?')[0] ?? '';
    if (request.method === 'GET' && path === '/health') return send(response, 200, { ok: true });

    const key = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    const who = key && (await access.authenticate(key));
    if (!who) {
      return send(response, 401, problem(new MatchaError('NOT_ALLOWED', 'A valid key is needed.')));
    }
    if (request.method !== 'POST') {
      return send(response, 405, problem(new MatchaError('BAD_INPUT', 'Use POST.')));
    }
    const body = await readJson(request);
    if (path === '/mcp') {
      const server = mcpServer(matcha, who);
      // No session id: every request stands alone, and the key decides who is calling.
      const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
      response.on('close', () => void server.close());
      await server.connect(transport as Parameters<typeof server.connect>[0]);
      return transport.handleRequest(request, response, body);
    }
    const name = /^\/v1\/([a-z.]+)$/.exec(path)?.[1];
    if (!name)
      return send(response, 404, problem(new MatchaError('NOT_FOUND', 'No such address.')));
    return send(response, 200, await matcha.call(who, name, body));
  };

  return createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (!(error instanceof MatchaError)) console.error(error);
      else if (error.code === 'INTERNAL') console.error(error.cause ?? error.message);
      if (response.headersSent) return response.end();
      const status = error instanceof MatchaError ? statuses[error.code] : 500;
      send(response, status, problem(error));
    });
  });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BIGGEST_REQUEST) throw new MatchaError('BAD_INPUT', 'The request is too big.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new MatchaError('BAD_INPUT', 'The request is not valid JSON.');
  }
}
