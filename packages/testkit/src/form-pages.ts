import { randomBytes } from 'node:crypto';

export interface Tea {
  name: string;
  kind: string;
  note: string;
  isSold: boolean;
}
export interface TeaBook {
  teas: Map<string, Tea>;
  labels: { title: string; color: string }[];
  /** How many times the site has sent its form back, because it did not take it. */
  refused: number;
  /** For some, it only says that it has saved them. Or it does, and tells somebody else. */
  ways: Map<string, 'only says so' | 'tells another one'>;
}

/** What the site puts in each of its forms, in other letters each time. Nothing is taken without it. */
const KEY = Buffer.from('kE9vR2sY5wQ8nB3tM6xZ');
const sealed = (mask: Buffer) => KEY.map((one, at) => one ^ (mask[at] ?? 0));
const newCode = () => {
  const mask = randomBytes(KEY.length);
  return mask.toString('hex') + Buffer.from(sealed(mask)).toString('hex');
};
const isCode = (code: string) => {
  const [mask = '', rest = ''] = code.match(/.{40}/g) ?? [];
  return Buffer.from(sealed(Buffer.from(mask, 'hex'))).toString('hex') === rest;
};

const KINDS = { '': '---------', 3: 'Green', 5: 'Black', 8: 'White' };

export const newTeaBook = (): TeaBook => ({
  teas: new Map([
    ['11', { name: 'Gyokuro', kind: '3', note: '', isSold: false }],
    ['12', { name: 'Assam', kind: '5', note: 'Second\nharvest', isSold: true }],
    ['13', { name: 'Ceylon', kind: '5', note: '', isSold: false }],
    ['14', { name: 'Sencha', kind: '3', note: 'From Uji', isSold: false }],
    ['15', { name: 'Silver needle', kind: '8', note: '', isSold: true }],
    ['16', { name: 'Keemun', kind: '5', note: '', isSold: false }],
  ]),
  labels: [],
  refused: 0,
  ways: new Map(),
});

/** The page picks a color for each new label. Nobody has to like it, but it is sent along. */
const labelPage = `<label>Title <input id="title"></label> <label>Color <input id="color"></label>
  <button id="make">Make it</button> <p id="said"></p>
  <script>
    color.value = '#' + Array.from({ length: 6 }, () => 'abcdef'[Math.floor(Math.random() * 6)]).join('');
    make.onclick = async () => {
      const body = JSON.stringify({ title: title.value, color: color.value.slice(1) });
      const headers = { 'content-type': 'application/json' };
      const answer = await fetch('/forms/labels', { method: 'POST', headers, body });
      said.textContent = answer.ok ? 'It is made' : 'That did not work';
    };
  </script>`;

interface Asked {
  url: URL;
  method: string;
  sent: () => Promise<string>;
}
type Answer = { title: string; body: string } | { to: string } | { status: number; json?: object };

const escaped = (text: string) =>
  text.replace(/[&<"]/g, (one) => ({ '&': '&amp;', '<': '&lt;', '"': '&quot;' })[one] ?? one);

const formOf = ({ name, kind, note, isSold }: Tea, problem = '') => `
  <form action="/search"><input name="q" aria-label="Search"></form>
  <p>${problem}</p>
  <form method="post"><input type="hidden" name="form_key" value="${newCode()}">
    <label>Name <input name="name" value="${escaped(name)}"></label>
    <label>Kind <select name="kind">${Object.entries(KINDS).map(
      ([value, text]) =>
        `<option value="${value}"${value === kind ? ' selected' : ''}>${text}</option>`,
    )}</select></label>
    <label>Note <textarea name="note">\n${escaped(note)}</textarea></label>
    <label>Sold out <input type="checkbox" name="sold"${isSold ? ' checked' : ''}></label>
    <input name="by" type="hidden" value="ada"><button name="press" value="save">Save</button></form>`;

/** A site that makes its pages itself, and where all that one can change is in a form. */
export async function answerForms(
  { url, method, sent }: Asked,
  book: TeaBook,
): Promise<Answer | undefined> {
  if (url.pathname === '/forms/labels/new') return { title: 'New label', body: labelPage };
  if (url.pathname === '/forms/labels' && method === 'POST') {
    const label = JSON.parse(await sent());
    book.labels.push(label);
    return { status: 201, json: { id: book.labels.length, ...label } };
  }
  const [, id = '', what = ''] = /^\/forms\/teas\/(\w+)(?:\/(\w+))?$/.exec(url.pathname) ?? [];
  if (!id) return undefined;
  const tea = id === 'new' ? { name: '', kind: '', note: '', isSold: false } : book.teas.get(id);
  if (!tea) return { status: 404 };
  const isForm = id === 'new' || what === 'edit';
  if (!isForm) {
    const body = `<p>${escaped(tea.name)}</p><p>${KINDS[tea.kind as '']}</p>`;
    return { title: 'Your tea', body };
  }
  const title = id === 'new' ? 'New tea' : tea.name;
  if (method !== 'POST') {
    const said = url.searchParams.has('done') ? 'Saved' : '';
    return { title, body: formOf(tea, said) };
  }
  const form = new URLSearchParams(await sent());
  if (!isCode(form.get('form_key') ?? '') || form.get('by') !== 'ada') return { status: 403 };
  const textOf = (name: string) => (form.get(name) ?? '').replaceAll('\r\n', '\n');
  const next = {
    ...{ name: textOf('name'), kind: textOf('kind'), note: textOf('note') },
    isSold: form.has('sold'),
  };
  if (!next.name || !next.kind) {
    book.refused += 1;
    return { title, body: formOf(next, 'Fill in all of it.') };
  }
  const to = id === 'new' ? String(book.teas.size + 11) : id;
  if (book.ways.get(to) !== 'only says so') book.teas.set(to, next);
  if (book.ways.get(to) === 'tells another one') return { to: `/forms/teas/${to}/edit` };
  return { to: id === 'new' ? `/forms/teas/${to}` : `/forms/teas/${to}/edit?done` };
}
