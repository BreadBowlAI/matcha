import type { Secret } from '@matcha/core';
import { MatchaError, siteCovers } from '@matcha/protocol';

/** The value of a key, when it may go to this address. Otherwise it says why not, and what to do. */
export function keyFor(name: string, address: string, secrets: Secret[]): string {
  const secret = secrets.find((item) => item.name === name);
  if (!secret) {
    throw new MatchaError('NOT_FOUND', `There is no secret called ${name} here.`, {
      next: 'secrets',
    });
  }
  const { kind, value, sites } = secret;
  if (kind === 'login' || !value) {
    throw new MatchaError('NOT_ALLOWED', `${name} is a login. Only keys can be used here.`, {
      next: `ask secret "An API key for ${sites[0]}" --name ${name}-key --site ${sites[0]} --as key`,
    });
  }
  if (!sites.some((site) => siteCovers(site, address))) {
    const { hostname } = new URL(address);
    throw new MatchaError(
      'NOT_ALLOWED',
      `${name} may only be used on ${sites.join(', ')}, over https.`,
      { next: `ask yes "why ${hostname} needs ${name}" --name ${name} --site ${hostname}` },
    );
  }
  return value;
}
