import { randomBytes } from 'node:crypto';

export interface Tea {
  name: string;
  kind: string;
  note: string;
  isSold: boolean;
  /** Only the forms of those that have this ask for it. */
  goesWith?: string[];
  /** Its page sends what is typed in there right away, and has a box of its own that is not in the form. */
  hasDrafts?: boolean;
  /** Only code of its page puts this in the form. */
  owner?: string;
}
export interface TeaBook {
  teas: Map<string, Tea>;
  labels: { title: string; color: string }[];
  /** How many times the site has sent its form back, because it did not take it. */
  refused: number;
  /** What came for each order, just as it was sent. */
  orders: string[];
  /** What people have written about all of them. */
  notes: string[];
  /** For some, it only says that it has saved them. Or it does, and tells somebody else. */
  ways: Map<string, 'only says so' | 'tells another one' | 'says a key'>;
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
  orders: [],
  notes: ['Too warm'],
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

/** Older pages get a piece of HTML back, and put it where it belongs. It says in there what went wrong, too. */
const shelfPage = `<label>Title <input id="title"></label> <button id="make">Add it</button>
  <p id="said"></p><table id="shelf"></table>
  <script>
    make.onclick = async () => {
      const answer = await fetch('/forms/shelf', { method: 'POST', body: new URLSearchParams({ title: title.value }) });
      const piece = new DOMParser().parseFromString(await answer.text(), 'text/xml');
      said.textContent = piece.querySelector('said').textContent;
      shelf.insertAdjacentHTML('beforeend', piece.querySelector('row')?.textContent ?? '');
    };
  </script>`;

interface Asked {
  url: URL;
  method: string;
  /** Where the browser says that it comes from. */
  from?: string | undefined;
  sent: () => Promise<string>;
}
type Answer =
  | { title: string; body: string }
  | { to: string }
  | { status: number; json?: object }
  | { xml: string };

const escaped = (text: string) =>
  text.replace(/[&<"]/g, (one) => ({ '&': '&amp;', '<': '&lt;', '"': '&quot;' })[one] ?? one);

/** Some sites put one in the address after a form is sent. */
const IN_ADDRESS = 'q8Zr2LwX0vTn5KbY7sHd';
const WITH = ['Milk', 'Sugar', 'Honey'];
const boxesOf = (has: string[]) =>
  WITH.map(
    (one) =>
      `<label><input type="checkbox" name="with[]" value="${one}"${has.includes(one) ? ' checked' : ''}>${one}</label>`,
  ).join(' ');

const REFUSED = 'Fill in all of it.';

/** One with two buttons, a box that says "0" when it is off, and a field that only the site has a name for. */
const orderPage = (
  to: string,
) => `<form method="post" action="/logout"><button>Sign out</button></form>
  <form method="post" enctype="multipart/form-data" action="${to}">
    <p><label for="state">State *</label> <select id="state" name="order[state]">
      <option value="1" selected>New</option><option value="2">Sent today</option><option value="3">Sent back</option></select></p>
    <textarea name="order[notes]"></textarea>
    <input type="hidden" name="order[gift]" value="0"><label><input type="checkbox" name="order[gift]" value="1" checked> It is a gift</label>
    <fieldset><legend>Speed</legend><label><input type="radio" name="speed" value="s" checked> Slow</label>
      <label><input type="radio" name="speed" value="f"> Fast</label></fieldset>
    <label>Name <input name="first"></label> <label>Name <input name="last"></label>
    <input type="file" name="bill"><button name="status" value="close">Close it</button>
    <button name="status" value="keep">Save</button></form>`;

const DRAFTS = `<label>Starred <input type="checkbox" name="star"></label>
  <script>for (const [name, on] of [['note', 'input'], ['star', 'change']]) {
    const field = document.querySelector(\`[name=\${name}]\`);
    const body = () => JSON.stringify({ [name]: name === 'star' ? field.checked : field.value });
    field.addEventListener(on, () => fetch('/forms/drafts', { method: 'POST', body: body() }));
  }
  document.querySelector('[name=press]').addEventListener('click', () =>
    fetch('/forms/drafts', { method: 'POST', body: '{"isSomeoneHere":true}' }));</script>`;

const formOf = ({ name, kind, note, isSold, goesWith, hasDrafts, owner }: Tea, problem = '') => `
  <form action="/search"><input name="q" aria-label="Search"></form>
  <p${problem === REFUSED ? ' class="form-error"' : ''}>${problem}</p>
  <form method="post"><input type="hidden" name="form_key" value="${newCode()}">
    <label>Name <input name="name" value="${escaped(name)}"></label>
    <label>Kind <select name="kind">${Object.entries(KINDS).map(
      ([value, text]) =>
        `<option value="${value}"${value === kind ? ' selected' : ''}>${text}</option>`,
    )}</select></label>
    <label>Note <textarea name="note">\n${escaped(note)}</textarea></label>
    <label>Sold out <input type="checkbox" name="sold"${isSold ? ' checked' : ''}></label>
    ${goesWith ? boxesOf(goesWith) : ''}
    <details><summary>More</summary><p>Nothing more.</p></details>
    <button type="button" name="count">Count it</button>
    <input name="by" type="hidden" value="ada"><button name="press" value="save">Save</button></form>
  ${hasDrafts ? DRAFTS : ''}
  ${owner ? `<script>document.forms[1].insertAdjacentHTML('beforeend', '<input type="hidden" name="owner" value="${owner}">')</script>` : ''}`;

/** A site that makes its pages itself, and where all that one can change is in a form. */
export async function answerForms(
  { url, method, from = '', sent }: Asked,
  book: TeaBook,
): Promise<Answer | undefined> {
  if (url.pathname === '/forms/labels/new') return { title: 'New label', body: labelPage };
  if (url.pathname === '/forms/labels' && method === 'POST') {
    const label = JSON.parse(await sent());
    book.labels.push(label);
    return { status: 201, json: { id: book.labels.length, ...label } };
  }
  if (url.pathname === '/forms/shelf/new') return { title: 'Shelf', body: shelfPage };
  if (url.pathname === '/forms/shelf') {
    const title = new URLSearchParams(await sent()).get('title') ?? '';
    const isThere = book.labels.some((one) => one.title === title);
    if (!isThere) book.labels.push({ title, color: '' });
    const row = `<row><![CDATA[<tr><td>${escaped(title)}</td><td>${book.labels.length}</td></tr>]]></row>`;
    const said = isThere ? 'There is one already' : 'Added';
    return { xml: `<?xml version="1.0"?><x><said>${said}</said>${isThere ? '' : row}</x>` };
  }
  // Many sites take someone back to where they came from, and the form remembers where that was.
  if (url.pathname === '/forms/cups/new') {
    if (method !== 'POST') {
      const back = `<input type="hidden" name="back" value="${escaped(from)}">`;
      const body = `<form method="post">${back}<label>Cup <input name="cup"></label><button>Save</button></form>`;
      return { title: 'New cup', body };
    }
    const back = new URLSearchParams(await sent()).get('back');
    return { to: back || `/forms/cups?from=${new URL(from).pathname}` };
  }
  if (url.pathname === '/forms/cups') return { title: 'Cups', body: 'Saved' };
  // Its form is empty again when it has taken something, and it always leads back to it.
  if (url.pathname === '/forms/notes' && method === 'POST') {
    const note = new URLSearchParams(await sent()).get('note') ?? '';
    const isLost = note.startsWith('Lost');
    const isBad = note.startsWith('Bad');
    if (!isLost && !isBad) book.notes.push(note);
    return { to: `/forms/notes${isBad ? '?problem' : ''}` };
  }
  if (url.pathname === '/forms/notes') {
    const isBad = url.searchParams.has('problem');
    const said = isBad ? '<p class="error">That is a bad note.</p><p>Bad one</p>' : '';
    const all = book.notes.map((one) => `<li><p>${escaped(one)}</p></li>`).join('');
    const form = '<form method="post"><label>Note <textarea name="note"></textarea></label>';
    return { title: 'Notes', body: `${said}<ul>${all}</ul>${form}<button>Add</button></form>` };
  }
  // The code of this page looks in the answer where to go.
  if (url.pathname === '/forms/mugs/new') {
    if (method !== 'POST') {
      const body =
        '<form method="post"><label>Mug <input name="mug"></label><button>Save</button></form>';
      return { title: 'New mug', body };
    }
    const mug = new URLSearchParams(await sent()).get('mug') ?? '';
    const elsewhere = { redirect: 'https://other.test/mugs/4' };
    const answers: Record<string, object> = {
      ...{ Tall: { redirect: '/forms/mugs/3?new=1' }, Wide: { ok: true }, Far: elsewhere },
      ...{ Own: { page: 'mine' } },
    };
    return mug === 'Flat' ? { status: 204 } : { status: 200, json: answers[mug] ?? {} };
  }
  if (url.pathname === '/forms/drafts') return { status: 200, json: { isKept: true } };
  if (url.pathname === '/forms/orders/7' && method === 'POST') {
    book.orders.push(await sent());
    return { to: '/forms/orders/7' };
  }
  if (url.pathname === '/forms/orders/7') return { title: 'Order 7', body: 'Thank you' };
  if (url.pathname === '/forms/orders/7/edit')
    return { title: 'Order', body: orderPage('/forms/orders/7') };
  if (url.pathname === '/forms/orders/8/edit')
    return { title: 'Order', body: orderPage('https://other.test/orders') };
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
    ...(tea.goesWith && { goesWith: form.getAll('with[]') }),
    ...(tea.hasDrafts && { hasDrafts: true }),
    ...(tea.owner && { owner: textOf('owner') }),
  };
  if (!next.name || !next.kind) {
    book.refused += 1;
    return { title, body: formOf(next, REFUSED) };
  }
  const to = id === 'new' ? String(book.teas.size + 11) : id;
  if (book.ways.get(to) !== 'only says so') book.teas.set(to, next);
  if (book.ways.get(to) === 'says a key')
    return { to: `/forms/teas/${to}/edit?done&token=${IN_ADDRESS}` };
  if (book.ways.get(to) === 'tells another one') return { to: `/forms/teas/${to}/edit` };
  return { to: id === 'new' ? `/forms/teas/${to}` : `/forms/teas/${to}/edit?done` };
}
