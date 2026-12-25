import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PersonDoor } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import { z } from 'zod';
import { page, script, style } from './person-page.ts';
import { send } from './send.ts';

const place = { x: z.number().min(0).max(10_000), y: z.number().min(0).max(10_000) };
const hand = z.discriminatedUnion('do', [
  z.object({ do: z.literal('click'), ...place }),
  z.object({ do: z.literal('scroll'), ...place, by: z.number().min(-5000).max(5000) }),
  z.object({ do: z.literal('text'), text: z.string().max(5000) }),
  z.object({ do: z.literal('key'), key: z.string() }),
]);

const code = z.object({ code: z.string().max(200) });
const tab = z.object({ tab: z.string() });
const secret = z.object({
  value: z.string().max(10_000).optional(),
  username: z.string().max(500).optional(),
  code: z.string().max(2000).optional(),
});
const finish = z.object({ state: z.enum(['done', 'no']), note: z.string().max(1000).optional() });

const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
const rules = [
  "default-src 'none'",
  `script-src ${hash(script)}`,
  `style-src ${hash(style)}`,
  "connect-src 'self'",
  'img-src blob:',
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** The page behind an ask's link, and the few calls it makes. */
export function personRoutes(door: PersonDoor) {
  return async (
    path: string,
    request: IncomingMessage,
    response: ServerResponse,
    body: () => Promise<unknown>,
  ): Promise<void> => {
    const [, token = '', call] = /^\/ask\/([A-Za-z0-9]+)(?:\/([a-z]+))?$/.exec(path) ?? [];
    if (request.method === 'GET' && token && !call) {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': rules,
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
      });
      response.end(page);
      return;
    }
    if (request.method !== 'POST') throw new MatchaError('NOT_FOUND', 'No such address.');
    const pass = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
    const read = async <T>(schema: z.ZodType<T>): Promise<T> => {
      const parsed = schema.safeParse(await body());
      if (parsed.success) return parsed.data;
      throw new MatchaError('BAD_INPUT', z.prettifyError(parsed.error));
    };

    switch (call) {
      case 'hello':
        return send(response, 200, await door.hello(token));
      case 'enter':
        return send(response, 200, await door.enter(token, (await read(code)).code));
      case 'see':
        return send(response, 200, await door.see(token, pass));
      case 'picture': {
        const picture = await door.picture(token, pass, (await read(tab)).tab);
        response.writeHead(200, {
          'content-type': 'image/jpeg',
          'cache-control': 'no-store',
          'x-size': `${picture.width} ${picture.height}`,
        });
        response.end(Buffer.from(picture.data, 'base64'));
        return;
      }
      case 'hand': {
        const { tab: at, input } = await read(tab.extend({ input: hand }));
        await door.hand(token, pass, at, input);
        return send(response, 200, {});
      }
      case 'secret': {
        await door.giveSecret(token, pass, await read(secret));
        return send(response, 200, {});
      }
      case 'show':
        return send(response, 200, await door.showSecret(token, pass));
      case 'delete':
        await door.deleteSecret(token, pass);
        return send(response, 200, {});
      case 'finish': {
        const { state, note } = await read(finish);
        await door.finish(token, pass, state, note);
        return send(response, 200, {});
      }
      default:
        throw new MatchaError('NOT_FOUND', 'No such address.');
    }
  };
}
