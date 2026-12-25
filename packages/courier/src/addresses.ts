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

const PRIVATE_NAMES = [
  'localhost',
  'local',
  'localdomain',
  'localdomain6',
  'internal',
  'home.arpa',
];
/** What Linux calls this machine and the way out of it. */
const PRIVATE_WORDS = ['localhost6', 'ip6-localhost', 'ip6-loopback', '_gateway'];

/** True for this machine and the local network. Checks the name only, not what DNS says. */
export function isPrivate(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const version = isIP(host);
  if (version > 0) return privateRanges.check(host, version === 6 ? 'ipv6' : 'ipv4');
  return (
    PRIVATE_NAMES.some((name) => host === name || host.endsWith(`.${name}`)) || !host.includes('.')
  );
}

/**
 * For Chromium: it can't find these at all, whoever asks. So a public page can't lead there either,
 * with a redirect, a page inside it, or a request. `own` are the names this machine knows by itself.
 * Names that DNS sends there are not in this, and also not those without a dot, like "router".
 */
export function privateHostRules(own: string[] = []): string {
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, at) => from + at);
  // "?" is any letter, or none. So the last one has to be a number: "10.a.example.com" is a site
  // like any other. And no "*", because Chromium also tries these with ":443" at the end.
  const numbers = [
    ...['0.???.???', '10.???.???', '127.???.???', '169.254.???', '192.168.???'],
    ...range(16, 31).map((second) => `172.${second}.???`),
    ...range(64, 127).map((second) => `100.${second}.???`),
  ];
  const names = [
    ...PRIVATE_NAMES.flatMap((name) => [name, `*.${name}`]),
    ...PRIVATE_WORDS,
    ...own.filter((name) => /^[\w.-]+$/.test(name)),
  ];
  const hosts = [
    ...numbers.flatMap((start) => range(0, 9).map((last) => `${start}.??${last}`)),
    // Written as numbers with colons. Hardly any site is opened like that, so all of them.
    '*:*:*',
    // With a dot at the end it is the same name.
    ...names.flatMap((name) => [name, `${name}.`]),
  ];
  return hosts.map((host) => `MAP ${host} ~NOTFOUND`).join(', ');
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
