import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PersonDoor } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import { z } from 'zod';
import { askPage } from './ask-page.ts';
import type { Page } from './page.ts';
import { send } from './send.ts';
import { vaultPage } from './vault-page.ts';

const place = { x: z.number().min(0).max(10_000), y: z.number().min(0).max(10_000) };
const hand = z.discriminatedUnion('do', [
  z.object({ do: z.literal('click'), ...place }),
  z.object({ do: z.literal('scroll'), ...place, by: z.number().min(-5000).max(5000) }),
  z.object({ do: z.literal('text'), text: z.string().max(5000) }),
  z.object({ do: z.literal('key'), key: z.string() }),
]);

const secretText = z.string().max(10_000);
const password = z.string().max(1000);
const entering = z.object({ password, first: z.string().max(100).optional() });
const newPassword = z.union([
  z.object({ old: password, password }),
  z.object({ recovery: password, password }),
]);
const id = z.object({ id: z.string() });
const tab = z.object({ tab: z.string() });
const given = z.object({
  value: secretText.optional(),
  username: z.string().max(500).optional(),
  code: z.string().max(2000).optional(),
});
const typed = given.extend({
  id: z.string().optional(),
  name: z.string(),
  kind: z.enum(['login', 'api_key']),
  sites: z.array(z.string()).max(50),
  note: secretText.optional(),
  no_code: z.boolean().optional(),
  only_me: z.boolean(),
  environments: z.array(z.string()),
  tags: z.array(z.string()).max(50).optional(),
});
const file = z.object({ text: z.string(), only_me: z.boolean() });
const which = z.object({ password, tags: z.array(z.string()).optional() });
const finish = z.object({ state: z.enum(['done', 'no']), note: z.string().max(1000).optional() });

type Read = <T>(schema: z.ZodType<T>) => Promise<T>;

/**
 * The two pages for a person, and the few calls they make: what is behind an ask's link, and
 * /vault. `owner` says whose vault that is.
 */
export function personRoutes(door: PersonDoor, owner: string) {
  return async (
    path: string,
    request: IncomingMessage,
    response: ServerResponse,
    body: () => Promise<unknown>,
  ): Promise<void> => {
    const [found, token, call] =
      /^\/(?:ask\/([A-Za-z0-9]+)|vault)(?:\/([a-z]+))?$/.exec(path) ?? [];
    if (!found) throw new MatchaError('NOT_FOUND', 'No such address.');
    if (request.method === 'GET' && !call) return sendPage(response, token ? askPage : vaultPage);
    if (request.method !== 'POST') throw new MatchaError('NOT_FOUND', 'No such address.');

    const pass = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
    const read: Read = async (schema) => {
      const parsed = schema.safeParse(await body());
      if (parsed.success) return parsed.data;
      throw new MatchaError('BAD_INPUT', z.prettifyError(parsed.error));
    };
    const tenant = token ? door.tenantOf(token) : owner;
    const answer = async (work: Promise<unknown>) => send(response, 200, (await work) ?? {});

    const readEnter = async () => {
      const { password: given, first } = await read(entering);
      return door.enter(tenant, given, first);
    };

    switch (call) {
      case 'hello':
        return answer(door.hello(tenant));
      case 'enter':
        return answer(readEnter());
      case 'password': {
        const { password: next, ...proof } = await read(newPassword);
        const known = 'old' in proof ? { password: proof.old } : proof;
        return answer(door.setPassword(tenant, known, next));
      }
    }
    if (!token) {
      switch (call) {
        case 'renew':
          return answer(door.renew(tenant, (await read(z.object({ password }))).password));
        case 'items':
          return answer(door.items(pass));
        case 'item':
          return answer(door.item(pass, (await read(id)).id));
        case 'save':
          return answer(door.save(pass, await read(typed)));
        case 'delete':
          return answer(door.remove(pass, (await read(id)).id));
        case 'import': {
          const { text, only_me } = await read(file);
          return answer(door.importLogins(pass, text, only_me));
        }
        case 'export': {
          const { password: given, tags } = await read(which);
          return answer(door.exportLogins(pass, given, tags));
        }
        case 'lock':
          return answer(door.lock(pass));
      }
      throw new MatchaError('NOT_FOUND', 'No such address.');
    }
    switch (call) {
      case 'see':
        return answer(door.see(token, pass));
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
        return answer(door.hand(token, pass, at, input));
      }
      case 'here':
        return answer(door.comeHere(token, pass));
      case 'secret':
        return answer(door.giveSecret(token, pass, await read(given)));
      case 'show':
        return answer(door.showSecret(token, pass));
      case 'delete':
        return answer(door.deleteSecret(token, pass));
      case 'unlock': {
        const { ids } = await read(z.object({ ids: z.array(z.string()) }));
        return answer(door.unlock(token, pass, ids));
      }
      case 'finish': {
        const { state, note } = await read(finish);
        return answer(door.finish(token, pass, state, note));
      }
    }
    throw new MatchaError('NOT_FOUND', 'No such address.');
  };
}

function sendPage(response: ServerResponse, { html, rules }: Page): void {
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': rules,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  });
  response.end(html);
}
