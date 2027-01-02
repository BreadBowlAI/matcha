import { inQuotes } from '@matcha/protocol';
import type { SendAnswer } from './ports.ts';

/** Where a site led on to after someone filled in a form, and what it said there. */
export interface Led {
  /** The site says something, or asks for a password. So nobody may miss it. */
  isLoud: boolean;
  /** What someone has to know about it. */
  host: string;
  page: string;
  more: string;
  /** The same for all that are alike, like "Order 7" and "Order 8". */
  kind: string;
}

export type Leads = (all: Led[]) => void;

/** More than these nobody reads. But whoever misses one hears that there are more. */
const MOST_LOUD = 12;
const MOST_PAGES = 20;

const slug = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, '-');

/** `sent` is what someone filled in. Where that shows, it is another one each time. */
export function ledTo(answer: SendAnswer, sent: string[]): Led {
  const { host, pathname } = new URL(answer.url);
  const { instead = '', remarks = [], isTaken, isSame, isShown, asksPassword } = answer;
  const why = isTaken
    ? ', and the page with the form has that now.'
    : isSame
      ? ', and the form had all of that in it before, too.'
      : isShown
        ? ', and what was sent stands there.'
        : ', and nothing there shows that it was taken.';
  const more = [
    why,
    asksPassword && ' It asks for a password.',
    remarks.length > 0 && ` It says: ${remarks.map(inQuotes).join(', ')}.`,
  ];
  const page = `${instead ? inQuotes(instead) : 'a page without a title'} (${pathname})`;
  const said = { host, page, more: more.filter(Boolean).join('') };
  const isLoud = remarks.length > 0 || asksPassword === true;
  const own = sent.flatMap((text) => [text.trim(), slug(text)]).filter(({ length }) => length > 2);
  const kind = own
    .toSorted((a, b) => b.length - a.length)
    .reduce((all, text) => all.replaceAll(text, '…'), Object.values(said).join('\n'))
    .replaceAll(/[\w-]*\d[\w-]*/g, '#');
  return { ...said, kind, isLoud };
}

/**
 * What to say about all of them: only where it led, because nobody knows if that is good. Those that are alike are
 * said together, and `whose` says which ones they are. Where a site says something, that comes first.
 */
export function sayLed(all: Led[], whose: (those: Led[]) => string = times): string[] {
  const [loud, quiet] = [
    alike(
      all.filter(({ isLoud }) => isLoud),
      ({ kind }) => kind,
    ),
    alike(
      all.filter(({ isLoud }) => !isLoud),
      ({ host, more }) => `${host} ${more}`,
    ),
  ];
  const said = [...loud.slice(0, MOST_LOUD), ...quiet].flatMap((those) => {
    const [one] = those;
    return one ? `${whose(those)}${one.host} led on to ${pagesOf(those)}${one.more}` : [];
  });
  const others = loud.slice(MOST_LOUD).flat();
  if (others.length > 0) {
    said.push(`${whose(others)}it led on to ${pagesOf(others)}, and each of them says something.`);
  }
  return said;
}

/** The ones that there are most of come first. */
const alike = (all: Led[], by: (one: Led) => string) =>
  [...Map.groupBy(all, by).values()].toSorted((a, b) => b.length - a.length);

/** One for each kind. What stands alone comes first: twelve people have a page each, and "/error" is another thing. */
function pagesOf(all: Led[]): string {
  const near = alike(all, ({ page }) => page.slice(page.lastIndexOf(' ('), page.lastIndexOf('/')));
  const pages = near.toReversed().flatMap((those) =>
    alike(those, ({ kind }) => kind).flatMap((same) => {
      const [one] = same;
      const isOne = same.every(({ page }) => page === one?.page);
      return one ? `${isOne ? '' : 'pages like '}${one.page}` : [];
    }),
  );
  const more = pages.length - MOST_PAGES;
  const left = more > 0 ? [`${more} more that are not said here`] : [];
  return inWords([...pages.slice(0, MOST_PAGES), ...left]);
}

const inWords = (all: string[]) =>
  all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : (all[0] ?? '');

const times = ({ length }: Led[]) => (length > 1 ? `${length} times, ` : '');
