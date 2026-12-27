import { isCss, type Path } from './fields.ts';

/** What someone wants to know of an element: what is written on it, and which elements inside of it. */
export interface Wanted {
  attributes: string[];
  /** By selector, in brackets, the way that it is in a path. */
  inside: Record<string, Wanted>;
}

/** All that these fields need of a page. Undefined when they need only its data. */
export function wantedOf(fields: Record<string, Path>): Wanted | undefined {
  const all = newWanted();
  const add = (path: Path, start: Wanted) => {
    let here = start;
    for (const part of path) {
      if (isCss(part)) {
        const next = here.inside[part] ?? newWanted();
        here.inside[part] = next;
        here = next;
      } else if (typeof part === 'object' && 'its' in part) add(part.its, here);
      else if (typeof part === 'string' && !here.attributes.includes(part)) {
        here.attributes.push(part);
      }
    }
  };
  for (const path of Object.values(fields)) if (isCss(path[0])) add(path, all);
  return Object.keys(all.inside).length > 0 ? all : undefined;
}

const newWanted = (): Wanted => ({ attributes: [], inside: {} });

/** What a page calls something, as a name: "Last updated:" is last_updated. */
export function nameFrom(label: string): string | undefined {
  const names = [label, label.replaceAll(/\([^()]*\)/g, ' ')].map((text) =>
    text
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}]+/gu, '_')
      .replaceAll(/^_+|_+$/g, ''),
  );
  return names.find((name) => /^[a-z]\w{1,29}$/.test(name));
}

/** What tells one thing from all others like it. */
export const NAMES = /^(?:name|title|headline|label|full_?name|display_?name|subject)$/i;
/** "h3", ".card-title" and the like: the page says itself that this is what something is about. */
export function isTitle(path: Path): boolean {
  const css =
    String(path.findLast(isCss))
      .slice(1, -1)
      .split(/[\s>]+/)
      .at(-1) ?? '';
  return /(?:^|\.)h[1-6]\b|(?:^|[^a-z])(?:title|headline)\b(?!-)|(?:Title|Headline)\b(?!-)/.test(
    css,
  );
}
const TAGS: Record<string, string> = { a: 'name', img: 'picture', time: 'date' };
/** They say what an element is on the page, and not what it is about. */
const WEAK =
  /^(?:a|p|div|span|img|td|li|dd|text|label|content|wrapper?|inner|outer|box|container|item|items|value|info|block|chip|link|links|card|cell|row|col|column|main|body|icon|field|url|data|line|paragraph|component|section|meta|header|list|badge|hidden|only|option)$/i;
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const LIKE: [name: string, pattern: RegExp][] = [
  ['version', /^v?\d+(?:\.\d+)+(?:[-+.]\w+)*$/i],
  ['price', /[€$£¥]\s?\d|\d\s?[€$£¥]/],
  ['rating', /\b\d(?:[.,]\d+)?\s*(?:\/|out of|of)\s*(?:5|10)\b/],
  ['date', new RegExp(`^\\d{4}-\\d\\d|\\b${MONTH}\\b.*\\b\\d{4}|\\d+[./]\\d+[./]\\d{2,4}$`, 'i')],
  ['count', /^[\d.,\s]+[kmb]?$/i],
];

/**
 * A name for something that is written on a page: "(span.gem-card__name)" is the name. When the selector
 * does not say it, what is written there can. `isLead` is what each row is about.
 */
export function nameInPage(path: Path, texts: string[], isLead = false): string {
  if (path.at(-1) === '@href') return 'link';
  if (path.at(-1) === '@datetime') return 'date';
  const css =
    path
      .findLast(isCss)
      ?.slice(1, -1)
      .split(/\s*>\s*|\s+/)
      .at(-1) ?? '';
  const [, tag = '', dotted, inside] =
    /^([\w-]*)(?:[.#]([\w-]+)|\[[\w-]+=([\w-]+)\])?/.exec(css) ?? [];
  const words = (dotted ?? inside ?? '')
    .split(/[-_]+|(?<=[a-z])(?=[A-Z])/)
    .map((word) => word.toLowerCase())
    .filter((word) => /^[a-z]{3,}$/.test(word));
  const last = words.at(-1);
  if (/^h[1-6]$/.test(tag)) return last && NAMES.test(last) ? last : 'title';
  if (last && !WEAK.test(last)) return last;
  const isMost = (pattern: RegExp) =>
    texts.filter((text) => text.length < 60 && pattern.test(text)).length > texts.length * 0.7;
  // "1,234 downloads" says it itself.
  const counted = texts.map((text) => /^[\d.,]+[kmb]?\s(?:\w+\s)?([a-z]{4,})$/i.exec(text)?.[1]);
  const [unit] = counted.filter((one) => one !== undefined);
  if (unit && counted.filter((one) => one === unit).length > texts.length * 0.7) return unit;
  if (isLead) return 'title';
  const kind = LIKE.find(([, pattern]) => isMost(pattern))?.[0];
  if (kind) return kind;
  return words.findLast((word) => !WEAK.test(word)) ?? TAGS[tag] ?? 'text';
}
