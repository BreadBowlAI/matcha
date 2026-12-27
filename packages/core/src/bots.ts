/** What the pages say that a site shows instead, when it wants to be sure that you are a person. */
const TITLES =
  /^(just a moment|client challenge|attention required|security check|checking your browser|verify(ing)? (that )?you\b|are you a (robot|human)|human verification|robot check|one more step|making sure you.re not a bot|oh noes!$)/i;

/** Google and YouTube send people to a page whose title is only an address. */
const PLACE = /^https:\/\/(?:[\w-]+\.)*google\.[a-z.]+\/sorry\//;

export const isBotCheck = (title: string, address = '') =>
  TITLES.test(title.trim()) || PLACE.test(address);

export const BOT_CHECK =
  'This is a check for robots, and not the page. Matcha does not try to get past it. Ask a person to do it, or use another site.';
