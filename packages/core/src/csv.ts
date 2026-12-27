import { checkSites, MatchaError, originOf, siteOf, type VaultItem } from '@matcha/protocol';
import { readSeed, writeSeed } from './codes.ts';
import { SHORTEST_SECRET } from './hide.ts';
import type { DeskItem, ItemDraft } from './ports.ts';

const HOW = 'Export your logins as CSV, and pick that file.';

/** What other password managers call these things, in the first line of the file they export. */
const COLUMNS = {
  name: ['name', 'title', 'account'],
  url: ['url', 'login_uri', 'website', 'web site', 'login url'],
  username: ['username', 'login_username', 'user name', 'login name', 'email'],
  value: ['password', 'login_password'],
  code: ['otpauth', 'login_totp', 'one-time password', 'totp', 'otpurl', 'otpsecret', 'otp'],
  note: ['note', 'notes', 'comments', 'extra'],
} as const;

export interface BroughtIn {
  drafts: ItemDraft[];
  /** What did not come along, or not all of it, and why. */
  left_out: { name: string; why: string }[];
}

/**
 * The names that Apple's Passwords app uses. Chrome, Firefox, Bitwarden and Proton Pass know them too, and
 * unlike Chrome's own they have a place for one-time codes.
 */
const TITLES = ['Title', 'URL', 'Username', 'Password', 'Notes', 'OTPAuth'];

/** Writes a CSV file that other password managers can read, and this one too. */
export function writeExport(
  items: Pick<VaultItem, 'name' | 'sites' | 'username' | 'value' | 'code' | 'note' | 'passkeys'>[],
) {
  const left_out: BroughtIn['left_out'] = [];
  const rows: string[][] = [];
  let count = 0;
  for (const item of items) {
    const { name, sites, username = '', value = '', code, note = '', passkeys = [] } = item;
    if (passkeys.length > 0) left_out.push({ name, why: "A CSV file can't hold its passkey." });
    if (!value && !code) continue;
    count++;
    const seed = code ? writeSeed(code, name, username) : '';
    // The others have one website for each login.
    for (const one of sites) rows.push([name, `${originOf(one)}/`, username, value, note, seed]);
  }
  const lines = [TITLES, ...rows].map((cells) => cells.map(inCell).join(','));
  return { text: `${lines.join('\r\n')}\r\n`, count, left_out };
}

const inCell = (text: string) =>
  /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

/** Reads the CSV file that another password manager exports. */
export function readExport(
  text: string,
  known: Pick<DeskItem, 'name' | 'sites' | 'username'>[],
  where: Pick<ItemDraft, 'only_me' | 'environments'>,
): BroughtIn {
  const [first = [], ...rows] = readCsv(text);
  const titles = first.map((title) => title.trim().toLowerCase());
  type Field = keyof typeof COLUMNS;
  const placesOf = (field: Field) =>
    COLUMNS[field].map((name) => titles.indexOf(name)).filter((at) => at >= 0);
  if (placesOf('value').length === 0 || placesOf('url').length === 0) {
    throw new MatchaError(
      'BAD_INPUT',
      `This file has no columns for websites and passwords. ${HOW}`,
    );
  }

  const drafts: ItemDraft[] = [];
  const left_out: BroughtIn['left_out'] = [];
  const names = new Set(known.map(({ name }) => name));
  const accounts = new Set(known.flatMap(accountsOf));
  for (const row of rows) {
    // Some have two columns for one thing, and fill in either.
    const cells = (field: Field) => placesOf(field).map((at) => row[at] ?? '');
    const read = (field: Field) =>
      cells(field)
        .find((text) => text.trim())
        ?.trim();
    // Passwords may start or end with a space.
    const [value = ''] = cells('value');
    const title = read('name') ?? read('url') ?? 'no name';
    const skip = (why: string) => left_out.push({ name: title, why });
    if (!value) {
      skip('It has no password.');
      continue;
    }
    if (value.length < SHORTEST_SECRET) {
      skip(`Its password is shorter than ${SHORTEST_SECRET} letters, so it can't be hidden.`);
      continue;
    }
    const sites = sitesIn(read('url') ?? '');
    if (sites.length === 0) {
      skip('It has no website.');
      continue;
    }
    const username = read('username');
    const account = accountsOf({ sites, username });
    if (account.some((one) => accounts.has(one))) {
      skip('You have a login for this account already.');
      continue;
    }
    for (const one of account) accounts.add(one);
    let code: ItemDraft['code'];
    try {
      const seed = read('code');
      code = seed ? readSeed(seed) : undefined;
    } catch (error) {
      skip(`It came along, but not its one-time code. ${(error as Error).message}`);
    }
    const name = nameFor(read('name') ?? sites[0] ?? '', names);
    names.add(name);
    const note = read('note');
    drafts.push({ ...where, name, kind: 'login', sites, username, value, code, note });
  }
  return { drafts, left_out };
}

const accountsOf = ({ sites, username }: Pick<DeskItem, 'sites' | 'username'>) =>
  sites.map((site) => JSON.stringify([siteOf(site), username?.toLowerCase() ?? '']));

/** Sites move sign-in pages around, so a login works on the whole site, like it did before. */
function sitesIn(text: string): string[] {
  const all = text.split(/,(?=\s*https?:\/\/)/i).flatMap((one) => {
    const address = one.trim();
    const url = URL.parse(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`,
    );
    if (!url || !/^https?:$/.test(url.protocol) || !url.hostname) return [];
    try {
      return checkSites([url.port ? url.host : siteOf(url.hostname)]);
    } catch {
      return [];
    }
  });
  return [...new Set(all)];
}

/** "GitHub (work)" becomes github-work, and a second one github-work-2. */
export function nameFor(title: string, taken: Set<string>): string {
  const plain = title
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll(/\p{Mark}/gu, '')
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 50);
  const name = plain.replace(/-+$/, '') || 'login';
  for (let count = 1; ; count++) {
    const made = count === 1 ? name : `${name}-${count}`;
    if (!taken.has(made)) return made;
  }
}

/** Rows of a CSV file. Text in quotes can hold commas, line breaks and doubled quotes. */
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  const cell = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|\n|\r|$)/y;
  const input = text.replace(/^\uFEFF/, '');
  while (cell.lastIndex < input.length) {
    const found = cell.exec(input);
    if (!found) {
      throw new MatchaError('BAD_INPUT', `This file is broken at row ${rows.length + 1}. ${HOW}`);
    }
    const [, value = '', end] = found;
    row.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    if (end === ',') continue;
    rows.push(row);
    row = [];
  }
  if (row.length > 0) rows.push(row);
  return rows.filter((cells) => cells.some((one) => one !== ''));
}
