import { inQuotes } from '@matcha/protocol';
import type { SendAnswer } from './ports.ts';

/** Where a site led on to after someone filled in a form, when nothing shows that it was taken. */
export interface Led {
  /** What someone has to know about it. */
  host: string;
  page: string;
  more: string;
  /** The same for all that are alike, like "Order 7" and "Order 8". */
  kind: string;
}

export type Leads = (all: Led[]) => void;

/** More than these nobody reads. */
const MOST_KINDS = 4;

const slug = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, '-');

/** `sent` is what someone filled in. Where that shows, it is another one each time. */
export function ledTo(answer: SendAnswer, sent: string[]): Led {
  const { host, pathname } = new URL(answer.url);
  const { instead = '', remarks = [], isSame, asksPassword } = answer;
  const why = isSame
    ? ', and the form had all of that in it before, too.'
    : ', and nothing there shows that it was taken.';
  const more = [
    why,
    asksPassword && ' It asks for a password.',
    remarks.length > 0 && ` It says: ${remarks.map(inQuotes).join(', ')}.`,
  ];
  const page = `${instead ? inQuotes(instead) : 'a page without a title'} (${pathname})`;
  const said = { host, page, more: more.filter(Boolean).join('') };
  const own = sent.flatMap((text) => [text.trim(), slug(text)]).filter(({ length }) => length > 2);
  const kind = own
    .toSorted((a, b) => b.length - a.length)
    .reduce((all, text) => all.replaceAll(text, '…'), Object.values(said).join('\n'))
    .replaceAll(/[\w-]*\d[\w-]*/g, '#');
  return { ...said, kind };
}

/**
 * What to say about all of them: only where it led, because nobody knows if that is good. Those that are alike are
 * said together, and `whose` says which ones they are.
 */
export function sayLed(all: Led[], whose: (those: Led[]) => string = times): string[] {
  const kinds = [...Map.groupBy(all, ({ kind }) => kind).values()].toSorted(
    (a, b) => b.length - a.length,
  );
  const said = kinds.slice(0, MOST_KINDS).flatMap((those) => {
    const [first] = those;
    if (!first) return [];
    const like = those.some(({ page }) => page !== first.page) ? 'pages like ' : '';
    return `${whose(those)}${first.host} led on to ${like}${first.page}${first.more}`;
  });
  const others = kinds.slice(MOST_KINDS).flat();
  if (others.length > 0) {
    said.push(
      `${whose(others)}it led on to other pages, and nothing there shows that it was taken.`,
    );
  }
  return said;
}

const times = ({ length }: Led[]) => (length > 1 ? `${length} times, ` : '');
