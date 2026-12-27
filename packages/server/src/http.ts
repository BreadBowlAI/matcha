import {
  createServer,
  type IncomingMessage,
  type Server as NodeServer,
  type ServerResponse,
} from 'node:http';
import type { Duplex } from 'node:stream';
import type { Access, Matcha } from '@matcha/core';
import { type ErrorCode, MatchaError, MOST_BYTES } from '@matcha/protocol';
import { personRoutes } from './person.ts';
import { BROKEN, problem } from './problem.ts';
import { send } from './send.ts';

const BIGGEST_REQUEST = 1_000_000;
/** Files travel in base64, which takes a third more. */
const BIGGEST_WITH_FILES = BIGGEST_REQUEST + Math.ceil(MOST_BYTES / 3) * 4;

const statuses: Record<ErrorCode, number> = {
  BAD_INPUT: 400,
  NOT_ALLOWED: 403,
  NEEDS_PERSON: 403,
  LOCKED: 423,
  NOT_FOUND: 404,
  PERSON_BUSY: 409,
  ENV_BUSY: 409,
  REF_STALE: 409,
  LOGIN_EXPIRED: 409,
  SITE_CHANGED: 502,
  NOT_DONE: 422,
  NOT_SUPPORTED: 501,
  INTERNAL: 500,
};

type Call = (name: string, input: unknown) => Promise<unknown>;

export interface ServerOptions {
  matcha: Matcha;
  access: Access;
  /** Names this server answers to, besides this machine. Stops other websites reaching it. */
  hosts?: string[];
  /** Whose vault /vault is. */
  owner?: string;
  /** Carries out a whole typed line, and says what to print. */
  typed?: (line: unknown, call: Call) => Promise<object>;
  /** Whoever says `hello` at /health is told the `proof`, and so knows that this is not a fake. */
  proof?: { hello: string; proof: string };
  /** Told to whoever has a key, so that a program can say when it is older or newer. */
  version?: string;
  /** Answers programs that ask for a connection to a website. They bring their own pass. */
  connect?: (request: IncomingMessage, socket: Duplex, head: Buffer) => Promise<void>;
}

/**
 * POST /typed          a line as it was typed. The command line uses this
 * POST /v1/<command>   plain JSON
 * POST /mcp            the same commands, for agents without a command line
 * GET  /ask/<link>     the page where a person helps
 * GET  /vault          the vault, for the person it belongs to
 * GET  /health
 * CONNECT <site>       for programs that were started with "matcha exec"
 */
export function matchaServer({
  matcha,
  access,
  hosts = [],
  owner = 'local',
  typed,
  connect,
  proof,
  version = '',
}: ServerOptions): NodeServer {
  const allowed = new Set(['localhost', '127.0.0.1', '[::1]', ...hosts]);
  const forPerson = personRoutes(matcha.person, owner);

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const { host = '', origin } = request.headers;
    const path = (request.url ?? '').split('?')[0] ?? '';
    const isPerson = /^\/(ask|vault)(\/|$)/.test(path);
    // Some other website, open in the person's own browser, could try to call us.
    // Only our own page may send an Origin, and only to its own routes.
    const strange = origin !== undefined && !(isPerson && URL.parse(origin)?.host === host);
    if (!allowed.has(host.replace(/:\d+$/, '')) || strange) {
      return send(response, 403, problem(new MatchaError('NOT_ALLOWED', 'Unknown caller.')));
    }
    if (request.method === 'GET' && path === '/health') {
      const isOurs = proof && request.headers.authorization === `Hello ${proof.hello}`;
      return send(response, 200, { matcha: true, ...(isOurs && { proof: proof.proof }) });
    }
    if (isPerson) return forPerson(path, request, response, () => readJson(request));

    const key = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    const who = key && (await access.authenticate(key));
    if (!who) {
      return send(response, 401, problem(new MatchaError('NOT_ALLOWED', 'A valid key is needed.')));
    }
    response.setHeader('matcha-version', version);
    if (request.method !== 'POST') {
      return send(response, 405, problem(new MatchaError('BAD_INPUT', 'Use POST.')));
    }
    const body = await readJson(request, BIGGEST_WITH_FILES);
    if (path === '/mcp') {
      // Only loaded when someone comes this way. Matcha starts much sooner without it.
      const { answerMcp, mcpServer } = await import('./mcp.ts');
      return answerMcp(mcpServer(matcha, who, version), { request, response, body });
    }
    if (path === '/typed' && typed) {
      const call: Call = (name, input) =>
        matcha.call(who, name, input).catch((error: unknown) => {
          note(error);
          throw error instanceof MatchaError ? error : new MatchaError('INTERNAL', BROKEN);
        });
      return send(response, 200, await typed(body, call));
    }
    const name = /^\/v1\/([a-z.-]+)$/.exec(path)?.[1];
    if (!name)
      return send(response, 404, problem(new MatchaError('NOT_FOUND', 'No such address.')));
    return send(response, 200, await matcha.call(who, name, body));
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      note(error);
      if (response.headersSent) return response.end();
      const status = error instanceof MatchaError ? statuses[error.code] : 500;
      send(response, status, problem(error));
    });
  });
  if (connect) {
    server.on('connect', (request, socket, head) => {
      connect(request, socket, head).catch((error: unknown) => {
        console.error(error);
        socket.destroy();
      });
    });
  }
  return server;
}

/** For the log of whoever runs this. The caller only hears that something went wrong. */
function note(error: unknown): void {
  if (!(error instanceof MatchaError)) console.error(error);
  else if (error.code === 'INTERNAL') console.error(error.cause ?? error.message);
}

async function readJson(request: IncomingMessage, most = BIGGEST_REQUEST): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    // Whoever is still sending hears no answer, so all of it has to come in first.
    if (size <= most) chunks.push(chunk);
  }
  if (size > most) throw new MatchaError('BAD_INPUT', 'The request is too big.');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new MatchaError('BAD_INPUT', 'The request is not valid JSON.');
  }
}
