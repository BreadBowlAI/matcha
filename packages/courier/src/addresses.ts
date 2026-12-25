import { BlockList, isIP } from 'node:net';
import { MatchaError, parseAddress } from '@matcha/protocol';

const privateRanges = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const) {
  privateRanges.addSubnet(network, bits, 'ipv4');
  privateRanges.addSubnet(`::ffff:${network}`, 96 + bits, 'ipv6');
}
privateRanges.addSubnet('::', 127, 'ipv6');
privateRanges.addSubnet('fc00::', 7, 'ipv6');
privateRanges.addSubnet('fe80::', 10, 'ipv6');

/** True for this machine and the local network. Checks the name only, not what DNS says. */
export function isPrivate(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const version = isIP(host);
  if (version > 0) return privateRanges.check(host, version === 6 ? 'ipv6' : 'ipv4');
  return /(^|\.)(localhost|local|internal|home\.arpa)$/.test(host) || !host.includes('.');
}

/**
 * For Chromium: it can't find these at all, whoever asks. So a public page can't lead there either,
 * with a redirect, a page inside it, or a request. Names that DNS sends there are not in this.
 */
export function privateHostRules(proxies: (string | undefined)[] = []): string {
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, at) => from + at);
  const hosts = [
    ...['0', '10', '127'].map((first) => `${first}.*.*.*`),
    ...['169.254', '192.168'].map((first) => `${first}.*.*`),
    ...range(16, 31).map((second) => `172.${second}.*.*`),
    ...range(64, 127).map((second) => `100.${second}.*.*`),
    ...['localhost', '*.localhost', '*.local', '*.internal', '*.home.arpa'],
    // Written as numbers with colons. Hardly any site is opened like that, so all of them.
    '*:*:*',
  ];
  // The way out can be on this machine or network, and then Chromium has to find that one.
  const ways = proxies.flatMap((proxy) => (proxy && URL.parse(proxy)?.hostname) || []);
  return [
    ...hosts.map((host) => `MAP ${host} ~NOTFOUND`),
    ...ways.map((host) => `EXCLUDE ${host}`),
  ].join(', ');
}

/** Only web pages, and only public ones unless the owner says otherwise. */
export function checkAddress(address: string, allowPrivate: boolean): string {
  const url = parseAddress(address);
  if (!url) throw new MatchaError('BAD_INPUT', 'That is not a full address, like https://…');
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new MatchaError('NOT_ALLOWED', 'Only http and https addresses can be opened.');
  }
  if (!allowPrivate && isPrivate(url.hostname)) {
    throw new MatchaError('NOT_ALLOWED', 'Private network addresses are turned off.');
  }
  return url.href;
}
