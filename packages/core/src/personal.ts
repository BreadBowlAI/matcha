/** A part of a text. */
export interface Span {
  from: number;
  to: number;
}

/** "@", also the way that data, addresses and web pages write it, and people who hope to hide it. */
const AT = /@|%(?:25){0,3}40|\\u0040|&(?:#64|#x40|commat);|\s?[[({]\s?at\s?[\])}]\s?/gi;
const DOT = /(?:\.|%2[eE]|\s?[[({]\s?dot\s?[\])}]\s?)/i.source;
const LOCAL = /[\p{L}\p{N}.!#$&'*+=?^_`{|}~%-]{1,64}$/u;
/** What comes before a name in an address is written like this too: "?mail%3Djane%40example.com". */
const ESCAPED = /%(?:25){0,3}(?!2[bBdDeE]|5[fF]|7[eE])[\da-fA-F]{2}/;
const DOMAIN = new RegExp(
  `^(?:[\\p{L}\\p{N}][\\p{L}\\p{N}-]{0,62}${DOT}){1,8}(\\p{L}{2,24})(?![\\p{L}\\p{N}@-])`,
  'u',
);
/** Like in "photo@2x.png" and "react@next.js". */
const FILE = /^(?:png|jpe?g|gif|webp|svg|avif|ico|css|m?[jt]sx?|json|html?|woff2?|mp4|webm)$/i;

/** Where the email addresses are in a text. */
export function emailsIn(text: string): Span[] {
  const found: Span[] = [];
  for (const { 0: sign, index } of text.matchAll(AT)) {
    const all = LOCAL.exec(text.slice(Math.max(0, index - 64), index))?.[0] ?? '';
    // What can't start a name is a sign around it, like in "(jane@example.com)" or "a=jane@example.com".
    const local = (all.split(ESCAPED).at(-1) ?? '').replace(
      /^.*[=?&!#$^`{|}](?=.)|^[.'*%-]+(?=\w)/,
      '',
    );
    const after = index + sign.length;
    const domain = DOMAIN.exec(text.slice(after, after + 256));
    const start = afterSign(text, index - local.length);
    // "git@github.com:…" is where code is, and nobody's address.
    if (!/[\p{L}\p{N}]/u.test(local) || local === 'git' || !domain) continue;
    if (FILE.test(domain[1] ?? '')) continue;
    found.push({ from: start, to: after + domain[0].length });
  }
  return found;
}

/** Data writes a new line as "\\n", and that letter belongs to no name. */
function afterSign(text: string, from: number): number {
  const escaped = /\\(?:u[\da-fA-F]{4}|[bfnrt])$/.exec(text.slice(Math.max(0, from - 1), from + 5));
  if (escaped) return from + 5;
  return text[from - 1] === '\\' && /[bfnrt]/.test(text[from] ?? '') ? from + 1 : from;
}

/** Seven to fifteen digits, with what people put between them. */
const NUMBERS =
  /(?:(?<![\p{L}\p{N}])|(?<=\\[nrt]|\\u[\da-fA-F]{4}))(?:\+|%2[bB])?\(?\d(?:[ \u00a0\u2009\u202f().\-\u2010-\u2015/]{0,3}\d){6,14}(?!\p{N})/gu;
const WORDS =
  /(?<!\p{L})(?:tel|telephones?|telefono?|teléfono|téléphone|telefone|phones?|mobil|mobile|móvil|celular|cell|cellphones?|handy|fax|whatsapp|wa\.me|sms|hotline|call|dial|msisdn|тел|телефон)(?!\p{L})|电话|電話|手机|手機|携帯|전화/iu;
/** Letters. A word this close before a number can say what it is. */
const BEFORE = 60;
/** And between them can be some more, like in "Phone (work): " and "Call us at ". */
const BETWEEN = /^[^\p{L}\p{N}]{0,12}(?:\p{L}{1,15}[^\p{L}\p{N}]{0,8}){0,3}$/u;

/** The same number, whoever writes it: with the code of the country, or without. */
export const numberOf = (text: string): string =>
  text
    .replaceAll(/%2[bB]/g, '')
    .replaceAll(/\D/g, '')
    .slice(-9);

/**
 * Where the phone numbers are in a text. Many other numbers are as long: dates, prices, orders. So one
 * counts when it is written like a phone number, when words before it say so, or when it was one before.
 */
export function phonesIn(text: string, isKnown: (number: string) => boolean): Span[] {
  const found: Span[] = [];
  for (const { 0: all, index } of text.matchAll(NUMBERS)) {
    const from = all.startsWith('(') && !all.includes(')') ? index + 1 : index;
    const to = index + all.length;
    const written = text.slice(from, to).replace(/^%2[bB]/, '+');
    // Something that is hidden already says nothing about what comes after it.
    const before = text
      .slice(Math.max(0, from - BEFORE - 20), from)
      .replaceAll(/\[hidden: \w+\]/g, '0')
      .slice(-BEFORE);
    if (isPhone(written, before, text.slice(to, to + 5)) || isKnown(numberOf(written))) {
      found.push({ from, to });
    }
  }
  return found;
}

const DATE =
  /^(?:(?:19|20)\d{2}([-./ ])\d{1,2}\1\d{1,2}(?!\d)|\d{1,2}([-./ ])\d{1,2}\2(?:19|20)\d{2}(?!\d)|(?:19|20)\d{2} ?[-‐-―/] ?(?:19|20)\d{2}(?!\d))/;
const IP = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const CARD = /^\d{4}([ -])\d{4}\1\d{4}\1\d{1,4}$/;
/** "1 234 567". */
const THOUSANDS = /^\+?\d{1,3}(?:[ .\u00a0\u2009\u202f]\d{3})+$/;
const MONEY = /[$€£¥₹₩₽#№]\s?$/u;
const MONEY_AFTER = /^\s?(?:[$€£¥₹₩₽%]|[A-Z]{3}\b)/u;
/** The way of North America: (555) 123-4567. */
const AMERICAN =
  /^(?:\+?1[ .\u00a0-]?)?(?:\([2-9]\d{2}\)[ .\u00a0-]{0,2}|[2-9]\d{2}[ .\u00a0-])\d{3}[ .\u00a0-]\d{4}$/;
/** The way of most others: 020 7946 0958, 0171/1234567, (030) 1234567. */
const WITH_ZERO = /^(?:\(0\d{1,4}\)|0\d{1,4})[ \u00a0/.-]{1,3}\d{2,}/;

function isPhone(written: string, before: string, after: string): boolean {
  const digits = written.replaceAll(/\D/g, '');
  if (DATE.test(written) || IP.test(written) || CARD.test(written)) return false;
  if (saysPhone(before)) return true;
  if (MONEY.test(before) || MONEY_AFTER.test(after)) return false;
  if (/^(?:\+|00)[1-9]/.test(written) && digits.length >= 8) {
    return written.startsWith('+')
      ? digits.length >= 10 || !THOUSANDS.test(written)
      : digits.length >= 11 && written.length > digits.length;
  }
  if (AMERICAN.test(written)) return true;
  return WITH_ZERO.test(written) && digits.length >= 9 && digits.length <= 12;
}

/** Do the words right before a number call it a phone number? */
function saysPhone(before: string): boolean {
  if (!before) return false;
  const words = before
    .replaceAll(/iphone/gi, ' ')
    // Code writes them as one: "phoneNumber", "home_phone".
    .replaceAll(/(?<=\p{Ll})(?=\p{Lu})|_/gu, ' ');
  let last: { end: number } | undefined;
  for (const { 0: word, index } of words.matchAll(new RegExp(WORDS, 'giu'))) {
    last = { end: index + word.length };
  }
  return last !== undefined && BETWEEN.test(words.slice(last.end));
}

const ENDING = 'png|jpe?g|jfif|gif|webp|avif|bmp|ico|heic|heif|tiff?|svg';
const IMAGE = new RegExp(`\\.(?:${ENDING})$`, 'i');
/** One that makes pictures smaller has the address of the real one in its own. */
const IMAGE_INSIDE = new RegExp(`\\.(?:${ENDING})(?=[?#&%]|$)`, 'i');
const NO_IMAGE = /\.(?:m?js|css|json|xml|html?|txt|pdf|woff2?|ttf|map|m3u8|mp3)$/i;
/** Letters that no address has, in data and pages. A list of them has a comma after each. */
const TOKEN = /[^\s"'<>()[\]{}`|]{5,}/g;
const INLINE = /data:image\/(?!svg)[^\s"'<>()]*/gi;

/** An address without the ways that data writes it. */
const plain = (address: string) =>
  address
    .replaceAll(/\\u002[fF]/g, '/')
    .replaceAll(/\\u0026/g, '&')
    .replaceAll(/\\+(?=\/)/g, '')
    .replaceAll('&amp;', '&');

/** Does an address lead to an image? `isKnown` is for those that don't look like it. */
export function isImage(address: string, isKnown: (url: URL) => boolean): boolean {
  const text = plain(address);
  if (!text.includes('/')) return false;
  const path = text.replace(/[?#].*/s, '');
  if (IMAGE.test(path) || IMAGE_INSIDE.test(text)) return true;
  const url = URL.parse(text.startsWith('//') ? `https:${text}` : text);
  return url !== null && /^https?:$/.test(url.protocol) && !NO_IMAGE.test(path) && isKnown(url);
}

/** Where the addresses of images are in a text, and images that are in there as a whole. */
export function imagesIn(text: string, isKnown: (url: URL) => boolean): Span[] {
  const found: Span[] = [];
  for (const { 0: all, index } of text.matchAll(INLINE)) {
    found.push({ from: index, to: index + all.length });
  }
  for (const { 0: all, index } of text.matchAll(TOKEN)) {
    // Nothing that long is an address.
    if (all.length > 10_000 || !/\/|\\u002f/i.test(all)) continue;
    const token = all.replace(/[\\,;.]+$/, '');
    if (isImage(token.replace(/^(?:url:|->)/, ''), isKnown)) {
      found.push({ from: index, to: index + token.length });
    }
  }
  return found;
}

/** What shows a picture, with all that is written in it. */
const SHOWS = /<(?:img|source|video|image|embed|object)(?:\s+[^\s=<>"]+(?:="[^"]*")?)*\s*\/?>/gi;
const LEADS = /(\s(?:src|srcset|poster|data|href|xlink:href|data-[\w-]+)=)"[^"]*[/:][^"]*"/gi;
const PAINTS = /url\(/gi;
/** Signs that are a part of how the page looks. */
const SIGN = /^(?:&quot;|["'])?(?:data:image\/svg|#)/i;

/** HTML, without where its pictures are. Most addresses don't say that they lead to one. */
export function withoutImages(html: string): string {
  const text = html.replaceAll(SHOWS, (tag) => tag.replaceAll(LEADS, '$1"[hidden: image]"'));
  let [safe, at] = ['', 0];
  for (const { 0: start, index } of text.matchAll(PAINTS)) {
    const from = index + start.length;
    if (from < at || SIGN.test(text.slice(from, from + 20))) continue;
    const to = text.indexOf(')', from);
    if (to < 0) break;
    safe += `${text.slice(at, from)}[hidden: image]`;
    at = to;
  }
  return safe + text.slice(at);
}
