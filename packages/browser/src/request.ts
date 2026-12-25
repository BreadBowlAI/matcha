import {
  hideTokens,
  namesIn,
  putIn,
  type Secret,
  type WebAnswer,
  type WebRequest,
} from '@matcha/core';
import { MatchaError, siteCovers } from '@matcha/protocol';
import { checkAddress } from './addresses.ts';

const ANSWER_MS = 60_000;
const BIGGEST_ANSWER = 10_000_000;
/** What you may need to go on: the next page, how long to wait, where it went. */
const USEFUL = ['link', 'location', 'retry-after', 'x-ratelimit-remaining', 'x-ratelimit-reset'];

/**
 * Asks an API something with saved keys. The agent writes `[secret: name]`, and only here, on
 * the way out to the key's own site, does that become the real value.
 */
export async function askApi(
  { url, method, headers: lines, body }: WebRequest,
  secrets: Secret[],
  allowPrivate: boolean,
): Promise<WebAnswer> {
  const place = checkAddress(url, allowPrivate);
  if (namesIn(new URL(place).host).length > 0) {
    throw new MatchaError('BAD_INPUT', 'A secret can not be part of the site name.');
  }
  // In a body it could end up in a post or a comment, where others can read it.
  const inBody = namesIn(body ?? '')[0];
  if (inBody) {
    throw new MatchaError(
      'NOT_ALLOWED',
      `A key only goes in a header or in the address, not in the body. Try: --header "Authorization: Bearer [secret: ${inBody}]"`,
    );
  }
  const value = (name: string): string => {
    const secret = secrets.find((item) => item.name === name);
    if (!secret) {
      throw new MatchaError('NOT_FOUND', `There is no secret called ${name} here.`, {
        next: 'secrets',
      });
    }
    if (secret.kind === 'login' || !secret.value) {
      throw new MatchaError('NOT_ALLOWED', `${name} is a login. Only keys can be used here.`, {
        next: `ask secret "An API key for ${secret.sites[0]}" --name ${name}-key --site ${secret.sites[0]} --as key`,
      });
    }
    if (!secret.sites.some((site) => siteCovers(site, place))) {
      const { hostname } = new URL(place);
      throw new MatchaError(
        'NOT_ALLOWED',
        `${name} may only be used on ${secret.sites.join(', ')}, over https.`,
        { next: `ask yes "why ${hostname} needs ${name}" --name ${name} --site ${hostname}` },
      );
    }
    return secret.value;
  };

  const address = putIn(url, (name) => encodeURIComponent(value(name)));
  const headers = new Headers();
  for (const line of lines) {
    const [, name = '', text = ''] = /^([\w-]+):\s*(.*)$/s.exec(line) ?? [];
    if (!name)
      throw new MatchaError('BAD_INPUT', `Write a header as "Name: value", not "${line}".`);
    headers.append(name, putIn(text, value));
  }
  if (body !== undefined && !headers.has('content-type') && isJson(body)) {
    headers.set('content-type', 'application/json');
  }

  const response = await fetch(address, {
    method,
    headers,
    // Another address could belong to someone else. The agent decides if it goes there.
    redirect: 'manual',
    signal: AbortSignal.timeout(ANSWER_MS),
    ...(body !== undefined && { body }),
  }).catch((error: Error) => {
    const why = error.cause instanceof Error ? error.cause.message : error.message;
    throw new MatchaError('SITE_CHANGED', `${new URL(place).host} did not answer. ${why}`);
  });
  const type = response.headers.get('content-type')?.split(';')[0] ?? '';
  return {
    status: response.status,
    type,
    headers: Object.fromEntries(
      USEFUL.flatMap((name) => {
        const text = response.headers.get(name);
        return text ? [[name, hideTokens(text)]] : [];
      }),
    ),
    body: await textOf(response, type),
  };
}

async function textOf(response: Response, type: string): Promise<string> {
  if (type && !/json|text|javascript|xml|x-www-form/.test(type)) {
    await response.body?.cancel();
    return `(${type}, not text)`;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > BIGGEST_ANSWER) throw new MatchaError('NOT_SUPPORTED', 'The answer was too big.');
    chunks.push(chunk);
  }
  return hideTokens(Buffer.concat(chunks).toString('utf8'));
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
