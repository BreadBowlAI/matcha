/** What the pages say that a site shows instead, when it wants to be sure that you are a person. */
const TITLES =
  /^(just a moment|client challenge|attention required|security check|checking your browser|verify(ing)? (that )?you\b|are you a (robot|human)|human verification|robot check|one more step|making sure you.re not a bot|vercel security checkpoint|oh noes!$)/i;

/** Google and YouTube send people to a page whose title is only an address. */
const PLACE = /^https:\/\/(?:[\w-]+\.)*google\.[a-z.]+\/sorry\//;

export const isBotCheck = (title: string, address = '') =>
  TITLES.test(title.trim()) || PLACE.test(address);

export const BOT_CHECK =
  'This is a check for robots, and not the page. Matcha does not try to get past it.';

/** What to type next, from what the tab said about it. */
export const nextAtCheck = (notices: string[], url: string, tab: string): string =>
  notices.some((notice) => saysBotCheck([notice]) && / matcha window\b/.test(notice))
    ? 'window'
    : askAtCheck(url, tab);

/** A tab says it with more: how to let a person do it there. */
export const saysBotCheck = (notices: string[]): boolean =>
  notices.some((notice) => notice.startsWith(BOT_CHECK));

/** The name of a site, for in a command. It picks that itself, and "$(…).example.com" would run something. */
export function sayable(url: string): string {
  const { host = '' } = URL.parse(url) ?? {};
  return /^[\w.:-]+$/.test(host) ? host : 'this site';
}

/** What to type, so that a person can do it in the tab where it is. */
export const askAtCheck = (url: string, tab: string): string =>
  `ask help "Show ${sayable(url)} that you are a person" --tab ${tab}`;
