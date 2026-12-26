import { getDomain, getPublicSuffix } from 'tldts';
import { MatchaError } from './errors.ts';

// "Private" suffixes count too, so alice.github.io and bob.github.io are different sites.
const options = { allowPrivateDomains: true } as const;

const isLoopback = (hostname: string) =>
  hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

/** The registrable site a host belongs to: mail.google.com -> google.com. */
export function siteOf(host: string): string {
  return getDomain(host, options) ?? host;
}

/** True when both hosts belong to the same site. Ports only matter for hosts without a domain. */
export function sameSite(a: string, b: string): boolean {
  return siteOf(a) === siteOf(b);
}

/** True for a name that many strangers share, like "com" or "github.io". */
export function isSharedSuffix(host: string): boolean {
  return getPublicSuffix(host, options) === host;
}

/** True for an ending that nobody has for themselves, like "com" or "co.uk". But "github.io" is a place too. */
export const isEnding = (host: string) =>
  getPublicSuffix(host, { allowPrivateDomains: false }) === host && host !== 'localhost';

/** May something limited to `site` be used at this address? Subdomains count. https only. */
export function siteCovers(site: string, address: string): boolean {
  const url = parseAddress(address);
  if (!url) return false;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
    return false;
  }
  return url.host === site || url.hostname === site || url.hostname.endsWith(`.${site}`);
}

/** True when something for the `old` sites goes nowhere else with these. */
export const staysOn = (old: string[], sites: string[]): boolean =>
  sites.every((site) => old.some((known) => siteCovers(known, originOf(site))));

/** https for real sites; http is only for this machine. */
export function originOf(host: string): string {
  const hostname = host.replace(/:\d+$/, '');
  return `${isLoopback(hostname) ? 'http' : 'https'}://${host}`;
}

export function parseAddress(address: string): URL | undefined {
  return URL.canParse(address) ? new URL(address) : undefined;
}

/**
 * Finishes an address the way a browser would: "example.com" gets https, and "/about" means
 * the same site as the page you are on.
 */
export function finishAddress(address: string, page?: string): string {
  if (/^[/#]/.test(address)) return URL.parse(address, page)?.href ?? address;
  // A colon and then a number is a port: "localhost:3000" has no "http:" yet.
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(address)) return address;
  const [host = ''] = address.split(/[/?#]/);
  return originOf(host) + address.slice(host.length);
}

/** The name of a site, from however someone writes it. */
export function checkSite(given: string): string {
  // With a dot at the end it is the same name, but it would look like another one.
  const name = (given.includes('://') && URL.parse(given)?.host) || given;
  const site = name.replace(/\.+(?=$|:\d+$)/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/.test(site)) {
    throw new MatchaError('BAD_INPUT', `${site} is not a host. Write it like github.com.`);
  }
  if (isEnding(site)) {
    throw new MatchaError(
      'BAD_INPUT',
      `${site} is only the end of a name. Write it like github.com.`,
    );
  }
  return site;
}

/** Refuses places that are not one site, before a secret is tied to them. */
export function checkSites(given: string[]): string[] {
  if (given.length === 0) {
    throw new MatchaError('BAD_INPUT', 'Say which site it is for: --site github.com');
  }
  const sites = given.map(checkSite);
  for (const site of sites) {
    if (isSharedSuffix(site)) {
      throw new MatchaError('BAD_INPUT', `${site} is shared by strangers. Name one site.`);
    }
  }
  return sites;
}
