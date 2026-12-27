/** What the pages say that a site shows instead, when it wants to be sure that you are a person. */
const TITLES =
  /^(just a moment|client challenge|attention required|security check|checking your browser|verify(ing)? (that )?you\b|are you a (robot|human)|human verification|robot check|one more step)/i;

export const isBotCheck = (title: string) => TITLES.test(title.trim());

export const BOT_CHECK =
  'This is a check for robots, and not the page. Matcha does not try to get past it. Ask a person to do it, or use another site.';
