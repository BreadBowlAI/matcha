import { getDomain, getPublicSuffix } from 'tldts';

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

/** May something limited to `site` be used at this address? Subdomains count. https only. */
export function siteCovers(site: string, address: string): boolean {
  const url = parseAddress(address);
  if (!url) return false;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
    return false;
  }
  return url.host === site || url.hostname === site || url.hostname.endsWith(`.${site}`);
}

/** https for real sites; http is only for this machine. */
export function originOf(host: string): string {
  const hostname = host.replace(/:\d+$/, '');
  return `${isLoopback(hostname) ? 'http' : 'https'}://${host}`;
}

export function parseAddress(address: string): URL | undefined {
  return URL.canParse(address) ? new URL(address) : undefined;
}
