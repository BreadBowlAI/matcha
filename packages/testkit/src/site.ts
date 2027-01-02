import { createHash, createPublicKey, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { type CodeSeed, codeAt } from '@matcha/core';
import { answerDesk, type Desk, newDesk } from './blank-pages.ts';
import { answerClub, type Club, newClub } from './club-pages.ts';
import { answerData } from './data-pages.ts';
import { answerFiles } from './file-pages.ts';
import { answerFilling } from './filling-pages.ts';
import { answerForms, newTeaBook, type TeaBook } from './form-pages.ts';
import { answerKeeping } from './keeping-pages.ts';
import { answerLending } from './lending-pages.ts';
import { answerOnly } from './only-pages.ts';
import { answerPeople } from './people-pages.ts';
import { answerPointing } from './pointing-pages.ts';
import { answerSent } from './sending-pages.ts';

const people = ['Jane Doe', 'Janet Roe', 'Sam Poe'];

/** What the "new API key" page shows. */
export const newKey = 'kX7pQ2mN9rT4vW8zB3cD';

/** What the "new API keys" page shows, each in another way. */
export const newKeys = {
  field: 'fK3mP8sW2xZ7bN4vQ9tJ',
  sentence: 'sR6yH1cL5gD8jT2nV7wB',
  table: 'tX4qM9kF3pZ6sC1vN8rG',
  line: 'lB7wJ2hY5dS9mK4xT1zQ',
  parts: 'pV8nC3rL6tG1fH5kW9yD',
  box: 'bM2zX7jQ4sN9vP6cR3hT',
};
/** And what that page has always shown. It only looks like a key, and nothing says what it is. */
export const accountId = 'acct8f14e45fceea167a5a36';
/** A link has its own words in its address. */
export const orderId = 'ord9c21d07be6f34a58b1';

/** What makes the codes that the longer sign-in asks for. Short turns, so tests need not wait. */
export const codeSeed: CodeSeed = {
  secret: 'JBSWY3DPEHPK3PXP',
  digits: 6,
  period: 2,
  algorithm: 'SHA-1',
};

export interface TestSite {
  origin: string;
  host: string;
  /** The same site under a name, for passkeys: they don't work on bare numbers. */
  named: string;
  /** Every request it got, as "GET /path". */
  seen: string[];
  /** Tickets that can be changed, and a switch that makes them look different. */
  desk: Desk;
  /** Where people can make an account. */
  club: Club;
  /** Teas, and forms to change them. */
  book: TeaBook;
  /** Messages that nobody cut short. */
  arrived: string[];
  close(): Promise<void>;
}

/**
 * A small fake website on this machine. Two of them on different ports count as two sites.
 * It has a login that uses a cookie with no end date, which Chromium forgets on restart.
 */
export async function startTestSite(): Promise<TestSite> {
  const seen: string[] = [];
  const known: Known = {
    ...{ passkeys: new Map(), usedCodes: new Set(), desk: newDesk(), club: newClub(), arrived: [] },
    book: newTeaBook(),
  };
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    respond(request, response, known).catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const host = `127.0.0.1:${port}`;
  return {
    origin: `http://${host}`,
    host,
    named: `http://localhost:${port}`,
    seen,
    desk: known.desk,
    club: known.club,
    book: known.book,
    arrived: known.arrived,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** What the site remembers. */
interface Known {
  passkeys: Map<string, { key: Buffer; count: number }>;
  usedCodes: Set<string>;
  desk: Desk;
  club: Club;
  book: TeaBook;
  arrived: string[];
}

/** Checks a passkey the way a real site does: the signature, and that the counter went up. */
function isGenuine(sent: Record<string, string>, { passkeys }: Known): boolean {
  const bytes = (name: string) => Buffer.from(sent[name] ?? '', 'base64');
  const passkey = passkeys.get(sent.id ?? '');
  if (!passkey) return false;
  const [data, client] = [bytes('data'), bytes('client')];
  const signed = Buffer.concat([data, createHash('sha256').update(client).digest()]);
  const key = createPublicKey({ key: passkey.key, format: 'der', type: 'spki' });
  const count = data.readUInt32BE(33);
  if (!verify('sha256', signed, key, bytes('signature')) || count <= passkey.count) return false;
  passkey.count = count;
  return true;
}

const passkeyPage = `
  <button id="make">Make a passkey</button> <button id="use">Sign in with a passkey</button>
  <p id="say"></p>
  <script>
    const text = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
    const isAuto = location.search === '?auto';
    if (isAuto) document.body.insertAdjacentHTML('beforeend', '<input autocomplete="username webauthn">');
    const send = async (path, sent) => (await fetch(path, { method: 'POST', body: JSON.stringify(sent) })).ok;
    const challenge = new Uint8Array(32);
    make.onclick = async () => {
      const made = await navigator.credentials.create({ publicKey: {
        challenge, rp: { name: 'Test' }, user: { id: new Uint8Array([7]), name: 'sam', displayName: 'Sam' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required' } } });
      await send('/passkeys/make', { id: made.id, key: text(made.response.getPublicKey()) });
      say.textContent = 'Passkey added';
    };
    use.onclick = async (event) => {
      say.textContent = 'Waiting for your passkey';
      const mediation = event ? 'optional' : 'conditional';
      const { id, response } = await navigator.credentials.get({ mediation, publicKey: { challenge } });
      const ok = await send('/passkeys/use', { id, data: text(response.authenticatorData),
        client: text(response.clientDataJSON), signature: text(response.signature) });
      if (ok) location = '/account'; else say.textContent = 'That passkey is not right';
    };
    // Asks as soon as it opens, and has no button for it.
    if (isAuto) { use.onclick(); use.remove(); }
  </script>`;

async function respond(
  request: IncomingMessage,
  response: ServerResponse,
  known: Known,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://site.test');
  const signedIn = /\bsession=yes\b/.test(request.headers.cookie ?? '');
  const query = url.searchParams.get('q') ?? '';
  const found = people.filter((name) => name.toLowerCase().includes(query.toLowerCase()));

  const page = (title: string, body: string, headers = {}) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers });
    response.end(`<!doctype html><title>${title}</title><h1>${title}</h1>${body}`);
  };
  const redirect = (location: string, headers = {}) => {
    response.writeHead(302, { location, ...headers });
    response.end();
  };
  const json = (status: number, data: object) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(data));
  };
  const sent = async () => {
    let text = '';
    for await (const chunk of request) text += chunk;
    return text;
  };
  const welcome = { 'set-cookie': 'session=yes; Path=/; HttpOnly' };

  const method = request.method ?? 'GET';
  const answer = await answerDesk({ url, method, signedIn, sent }, known.desk);
  if (answer) {
    if ('to' in answer) return redirect(answer.to);
    if ('json' in answer) return json(answer.status, answer.json);
    return page(answer.title, answer.body);
  }
  const form = await answerForms({ url, method, from: request.headers.referer, sent }, known.book);
  if (form) {
    if ('to' in form) return redirect(form.to);
    if ('status' in form) return json(form.status, form.json ?? {});
    if ('xml' in form) {
      response.setHeader('content-type', 'text/xml');
      response.end(form.xml);
      return;
    }
    return page(form.title, form.body);
  }
  if (/^\/(club|ids)\//.test(url.pathname)) {
    const { cookie = '', host } = request.headers;
    const here = new URL(url.pathname + url.search, `http://${host}`);
    return answerClub({ url: here, method, cookie, sent, page, redirect }, known.club);
  }
  if (url.pathname.startsWith('/files')) return answerFiles({ url, method, response, page });
  if (/^\/people(?:\/|$)/.test(url.pathname)) return answerPeople({ url, response, page });
  if (/^\/data(?:\/|$)/.test(url.pathname)) {
    return answerData({ url, request, response, page, redirect, json });
  }
  if (url.pathname.startsWith('/only/')) return answerOnly({ url, response, page });
  if (url.pathname.startsWith('/filling/')) {
    return answerFilling({ url, method, sent, page, redirect });
  }
  if (url.pathname.startsWith('/pointing/')) return answerPointing({ url, response, page });
  if (url.pathname.startsWith('/keeping')) {
    return answerKeeping({ url, request, response, page, json });
  }
  if (url.pathname.startsWith('/lending/')) {
    return answerLending({ url, method, request, response, sent, page, redirect });
  }
  if (url.pathname.startsWith('/sending/')) {
    return answerSent({ url, method, request, response, sent, page, json });
  }

  switch (url.pathname) {
    case '/login': {
      if (request.method !== 'POST') {
        return page(
          'Sign in',
          `<form method="post"><input name="user" aria-label="Username">
           <input name="password" type="password" aria-label="Password">
           <button>Sign in</button></form>`,
        );
      }
      const ok = new URLSearchParams(await sent()).get('password') === 'correct horse';
      return ok ? redirect('/account', welcome) : redirect('/login');
    }
    // One question per page: the email, the password, and a code from an app.
    case '/enter': {
      const form = new URLSearchParams(request.method === 'POST' ? await sent() : '');
      const ask = (title: string, field: string) =>
        page(
          title,
          `<form method="post">${field}<button>Next</button></form>
          <form><input type="email" placeholder="Subscribe to our newsletter"></form>`,
        );
      if (form.get('password') === 'correct horse') {
        return ask('Two steps', '<input name="otp" inputmode="numeric" aria-label="6-digit code">');
      }
      if (form.get('email') === 'sam') {
        return ask('Welcome', '<input name="password" type="password" aria-label="Password">');
      }
      const otp = form.get('otp') ?? '';
      const now = Date.now();
      const codes = await Promise.all([0, 1].map((ago) => codeAt(codeSeed, now - ago * 2000)));
      if (codes.includes(otp) && !known.usedCodes.has(otp)) {
        known.usedCodes.add(otp);
        return redirect('/account', welcome);
      }
      return ask('Sign in', '<input name="email" autocomplete="username" aria-label="Email">');
    }
    // Everything in one form, and a page of its own to say no.
    case '/enter-once': {
      if (request.method !== 'POST') {
        return page(
          'Sign in',
          `<form method="post"><input name="email" aria-label="Email">
           <input name="password" type="password" aria-label="Password">
           <input name="mfa" aria-label="Enter your MFA code"><button>Log in</button></form>`,
        );
      }
      const form = new URLSearchParams(await sent());
      const now = Date.now();
      const codes = await Promise.all([0, 1].map((ago) => codeAt(codeSeed, now - ago * 2000)));
      return form.get('password') === 'correct horse' && codes.includes(form.get('mfa') ?? '')
        ? redirect('/account', welcome)
        : page('Sorry', '<h1>Login failure</h1><p>Try again later.</p>');
    }
    // A web app that only listens to its button, and says no without leaving the page.
    case '/enter-app':
      return page(
        'App',
        `<input id="user" aria-label="Email"><input id="pass" type="password" aria-label="Password">
         <button onclick="fetch('/login', { method: 'POST', body: new URLSearchParams({ password: pass.value }) })
           .then((r) => { if (r.url.endsWith('/account')) location = '/account'; else say.textContent = 'Wrong'; })">
           Log in</button><p id="say"></p>`,
      );
    // One form with what nobody can know from outside, and three that look like signing in.
    case '/enter-odd':
      return page(
        'Sign in',
        `<form method="post" action="/login"><input name="org" aria-label="Company ID">
         <input name="user" aria-label="User name">
         <input name="password" type="password" aria-label="Password"><button>Log in</button></form>`,
      );
    case '/join':
      return page(
        'Tea club',
        `<h1>Create your account</h1><form method="post" action="/login">
         <input name="email" type="email" aria-label="Email">
         <input name="password" type="password" aria-label="Password"><button>Join</button></form>`,
      );
    case '/code':
      return page(
        'How to',
        `<pre><code>def f(x):\n    <b>if</b> x:\n        <a href="/f">return</a> 1</code></pre>
         <textarea aria-label="Note">one\n  two</textarea>`,
      );
    // A site that does not say what it sends.
    case '/bare':
      response.writeHead(200);
      response.end(
        url.searchParams.has('picture') ? Buffer.from([0x89, 0x50, 0, 0xff]) : 'only words',
      );
      return;
    case '/bare-app':
      return page('Bare', "<script>fetch('/bare'); fetch('/bare?picture')</script>");
    case '/lines': {
      const text = (url.searchParams.get('say') ?? '').replaceAll('<', '&lt;');
      return page('Lines', `<h1>All of it</h1><pre>${text}</pre>`);
    }
    case '/letter':
      return page(
        'Tea club',
        `<h1>Fresh tea, every week</h1><form method="post" action="/login">
         <input name="email" type="email" aria-label="Email"><button>Subscribe</button></form>`,
      );
    case '/enter-two':
      return page(
        'Sign in',
        `<input aria-label="User name"><input type="password" aria-label="Password">
         <button onclick="fetch('/two/next')">Next</button>
         <button onclick="fetch('/two/continue')">Continue</button>`,
      );
    // Takes everything, and then does not say that you are in.
    case '/enter-phone':
    case '/enter-quiet': {
      if (request.method !== 'POST') {
        return page(
          'Sign in',
          `<form method="post"><input name="email" aria-label="Email">
           <input name="password" type="password" aria-label="Password"><button>Log in</button></form>`,
        );
      }
      await sent();
      return url.pathname === '/enter-phone'
        ? page('One more step', '<p>Check your phone, and tap Yes.</p>')
        : page('Tea club', '<p>Green tea is on sale.</p>');
    }
    case '/setup-codes':
      return page(
        'Two steps',
        `<button onclick="key.textContent = 'jbsw y3dp ehpk 3pxp'">Set up codes</button>
         <button id="key"></button><input aria-label="Code from your app">`,
      );
    case '/passkeys':
      return page('Passkeys', passkeyPage);
    case '/passkeys/make': {
      const { id, key } = JSON.parse(await sent());
      known.passkeys.set(id, { key: Buffer.from(key, 'base64'), count: 0 });
      return json(200, {});
    }
    case '/passkeys/use': {
      const ok = isGenuine(JSON.parse(await sent()), known);
      response.writeHead(ok ? 200 : 401, ok ? welcome : {});
      response.end();
      return;
    }
    // Web apps keep things in the browser, in three more places than cookies.
    case '/keep':
      return page(
        'Keep',
        `<p id="p">Working</p><script>
          document.cookie = 'kept=yes; max-age=3600';
          localStorage.kept = 'local'; sessionStorage.kept = 'session';
          const open = indexedDB.open('kept', 1);
          open.onupgradeneeded = () => open.result.createObjectStore('all').put({ is: 'database' }, 'kept');
          open.onsuccess = () => { p.textContent = 'All kept'; };
        </script>`,
      );
    case '/kept':
      return page(
        'Kept',
        `<p id="p">Working</p><script>
          const open = indexedDB.open('kept', 1);
          open.onupgradeneeded = () => open.result.createObjectStore('all');
          open.onsuccess = () => {
            const get = open.result.transaction('all').objectStore('all').get('kept');
            get.onsuccess = () => { p.textContent = ['Kept:', document.cookie, localStorage.kept,
              sessionStorage.kept, get.result?.is].join(' '); };
          };
        </script>`,
      );
    case '/account':
      return signedIn ? page('Your account', '<p>Welcome back</p>') : redirect('/login');

    // A site that sends finished pages.
    case '/search':
      return page(
        'Search',
        found.length > 0
          ? found.map((name) => `<div class="hit"><a href="/p/${name}">${name}</a></div>`).join('')
          : '<p class="none">Nobody found</p>',
      );
    // A web app that sends an empty page, then loads its data.
    case '/app':
      return page(
        'App',
        `<div id="list"></div><script>
          fetch('/api/people?q=' + encodeURIComponent(new URLSearchParams(location.search).get('q')))
            .then((r) => r.json())
            .then(({ results }) => { list.innerHTML = results.length
              ? results.map((p) => '<div class="hit"><a href="/p/' + p.name + '">' + p.name + '</a></div>').join('')
              : '<p class="none">Nobody found</p>'; });
        </script>`,
      );
    case '/api/people':
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({ results: found.map((name) => ({ name })), access_token: 'tok-12345678' }),
      );
      return;
    case '/api/private':
      return json(signedIn ? 200 : 401, { results: signedIn ? [{ name: 'Only for you' }] : [] });
    // For programs: takes a key in a header or in the address, and repeats what it got.
    case '/api/echo': {
      const key = request.headers.authorization ?? `Bearer ${url.searchParams.get('key')}`;
      const echo = { method: request.method, key, type: request.headers['content-type'] };
      const more = { body: await sent(), next_page_token: 'page-2-of-the-list' };
      return json(key === `Bearer ${newKey}` ? 200 : 401, { ...echo, ...more });
    }

    // Pages that change without going anywhere.
    case '/list':
      return page(
        'List',
        `<ul id="items"><li>Milk</li><li>Bread</li></ul>
         <button onclick="setTimeout(() => { items.lastChild.remove();
           items.insertAdjacentHTML('beforeend', '<li>Eggs</li>'); }, 50)">Swap</button>
         <select aria-label="Size" onchange="picked.textContent = 'Size ' + value">
           <option>Small</option><option value="Large">Large (3 left)</option></select><p id="picked"></p>
         <button disabled>Switched off</button>`,
      );
    // Lists that the site made itself, in all the ways that sites do that. A link in the menu is
    // called like one of the choices.
    case '/lists': {
      const list = (id: string, more: string, options: string[], role = 'role="option"') =>
        `<ul id="${id}" ${more}>${options
          .map((one) => `<li ${role} style="cursor: pointer">${one}</li>`)
          .join('')}</ul>`;
      return page(
        'Lists',
        `<nav><a href="/later">Travel</a></nav><p id="say"></p>
         <button id="kind" role="combobox" aria-label="Category" aria-haspopup="listbox"
           aria-expanded="false" onclick="kinds.hidden = !kinds.hidden">Pick one</button>
         <button id="size" onclick="sizes.hidden = false">Size</button>
         ${list('sizes', 'hidden', ['Extra small', 'Large (3 left)', 'Extra large'], '')}
         ${list('colours', 'role="listbox" aria-label="Colour" aria-multiselectable="true"', ['Red', 'Green', 'None'])}
         ${list('shapes', 'role="listbox" aria-label="Shape"', ['Round', 'None'])}
         <select id="lands" aria-label="Countries" multiple onchange="say.textContent = 'Countries: ' +
           [...selectedOptions].map((one) => one.textContent)"><option>Norway<option>Peru<option>Fiji</select>
         <input id="town" role="combobox" aria-label="Town">
         ${list('towns', 'role="listbox" hidden', [])}
         <button onclick="location = '/later'">Language</button>
         ${list('kinds', 'role="listbox" hidden', ['Travel', 'Meals', 'Not now'])}
         <button id="tag" aria-haspopup="listbox" onclick="tags.hidden = !tags.hidden; if (tags.hidden) save()">Labels</button>
         ${list('tags', 'role="listbox" aria-multiselectable="true" hidden', ['Bug', 'Idea'])}
         <script>
           const pick = (list, name, then) => { list.onclick = ({ target }) => {
             if (target.localName !== 'li') return;
             say.textContent = name + ' is ' + target.textContent; then(target); }; };
           pick(kinds, 'Category', ({ textContent }) => { kinds.hidden = true; kind.textContent = textContent; });
           pick(sizes, 'Size', () => { sizes.hidden = true; });
           pick(shapes, 'Shape', () => {});
           pick(towns, 'Town', ({ textContent }) => { towns.hidden = true; town.value = textContent; });
           pick(colours, 'Colour', (one) => { one.ariaSelected = String(one.ariaSelected !== 'true');
             say.textContent = 'Colours: ' + [...colours.querySelectorAll('[aria-selected=true]')].map((one) => one.textContent); });
           // Only when it closes, it has them all.
           const save = () => { say.textContent = 'Saved ' + [...tags.querySelectorAll('[aria-selected=true]')].map((one) => one.textContent); };
           tags.onclick = ({ target }) => { target.ariaSelected = String(target.ariaSelected !== 'true'); };
           kinds.lastChild.ariaDisabled = 'true';
           town.oninput = () => setTimeout(() => { towns.hidden = false;
             towns.innerHTML = ['Oslo, Norway', 'Bergen, Norway'].filter((one) => one.includes(town.value))
               .map((one) => '<li role="option">' + one + '</li>').join(''); }, 300);
         </script>`,
      );
    }
    // A shop where everything is slow, and a list is taken away long before the next one comes.
    case '/slow-shop': {
      const rows = (of: string) =>
        Array.from({ length: 12 }, (_, at) => `<li>${of} ${at + 1}</li>`).join('');
      return page(
        'Slow shop',
        `<ul id="list">${rows('Tea')}</ul><p id="say"></p><div id="more"></div>
         <script>
           const ask = (then, ms) => fetch('/api/people?q=').then(() => setTimeout(then, ms));
           const swap = () => { list.innerHTML = ''; ask(() => { list.innerHTML = '${rows('Mug')}'; }, 1200); };
           const save = () => ask(() => { say.textContent = 'Saved'; }, 500);
           const pick = (one) => { size.textContent = one; sizes.hidden = true; };
           const app = () => { history.pushState(0, '', '/slow-shop/all');
             list.innerHTML = '${rows('A rather long name for a cup, number').repeat(4)}'; };
           setTimeout(() => { more.innerHTML = '<label>Your name <input></label>'
             + '<label><input type="checkbox"> Gift</label>'
             + '<button id="size" onclick="sizes.hidden = false" aria-label="Size" aria-haspopup="listbox">Size</button>'
             + '<ul id="sizes" hidden><li><button onclick="pick(this.textContent)">Large</button></li></ul>'
             + '<button onclick="swap()">Mugs</button><button onclick="save()">Save</button>'
             + '<button onclick="app()">Everything</button>'; }, 700);
         </script>`,
      );
    }
    // Big web apps are busy for a while after everything has arrived, and then build the page. With
    // ?slow they stay busy until the end, like everything does on a slow machine.
    case '/heavy': {
      const isSlow = url.searchParams.has('slow');
      return page(
        'Heavy',
        `<div id="list"></div><script>
          let left = ${isSlow ? 12 : 5};
          const work = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };
          const add = () => { list.insertAdjacentHTML('beforeend', '<p>Part ' + left-- + '</p>');
            if (left > 0) setTimeout(add, 60); };
          const stay = () => { work(110); if (left > 0) setTimeout(stay); };
          setTimeout(() => { work(500); add(); ${isSlow ? 'stay();' : ''} });
        </script>`,
      );
    }
    // A box lies over everything. With ?cookies it asks about those, and one button says no.
    case '/covered': {
      const about = url.searchParams.has('cookies')
        ? 'We use cookies to sell you tea.'
        : (url.searchParams.get('say') ?? 'Win a tea pot!');
      const no = url.searchParams.has('no')
        ? '<button onclick="box.remove()">Reject all</button>'
        : '';
      return page(
        'Covered',
        `<button onclick="say.textContent = 'You went on'">Go on</button><p id="say"></p>
         <div id="box" style="position: fixed; inset: 0; background: white">${about}
           <a href="/cookies">Decline by letter</a>
           <button onclick="box.remove(); say.textContent = 'You said yes'">Accept all</button>${no}</div>`,
      );
    }
    // Cards, with something else to press in the middle of them. The last has nothing else.
    case '/cards': {
      const card = (name: string, inside: string, more = '') =>
        `<div ${more} aria-label="${name}" style="width: 300px; height: 90px; display: grid; place-items: center"
           onclick="say.textContent += '${name}. '">${inside}</div>`;
      const inner = (name: string) =>
        `<button onclick="event.stopPropagation(); say.textContent += '${name}! '">${name}</button>`;
      const isOne = 'role="button" tabindex="0"';
      const full = 'display: grid; grid-template-columns: 1fr 1fr; width: 300px; height: 90px';
      return page(
        'Cards',
        `${card('Tea pot', inner('Delete'), isOne)}
         ${card('Tea tin', `<p>Of tin</p>`, isOne)}
         ${card('Tea set', `<span style="${full}">${inner('Buy')}${inner('Throw away')}</span>`, isOne)}
         <p id="say"></p>`,
      );
    }
    // Asks if you are sure, with the same word on its button again. There are three ways to keep
    // people from the rest of a page. One is only a promise: what opens next to that box still works.
    case '/sure': {
      const way = url.searchParams.get('way');
      const tea = (name: string) =>
        `<li>${name} <button onclick="ask('${name}')">Delete</button></li>`;
      const start = {
        native: '<dialog id="box">',
        inert: '<div id="box" role="dialog" hidden>',
      }[way ?? ''];
      const over = 'position: fixed; inset: 0; background: white';
      return page(
        'Sure',
        `<div id="rest"><ul>${tea('Tea pot')}${tea('Tea tin')}</ul><p id="say"></p></div>
         ${start ?? `<div id="box" role="dialog" aria-modal="true" style="${over}" hidden>`}
           <p id="about"></p><button onclick="shut()">Cancel</button>
           <button onclick="shut(); say.textContent = about.textContent + ' Yes.'">Delete</button>
           <button onclick="more.hidden = false">More</button>
         ${way === 'native' ? '</dialog>' : '</div>'}
         <button id="more" style="position: fixed; right: 0; bottom: 0" hidden>Delete</button>
         <script>
           const ask = (name) => {
             about.textContent = 'Delete ' + name + '?';
             if (box.showModal) box.showModal();
             else box.hidden = false;
             rest.inert = ${way === 'inert'};
           };
           const shut = () => {
             if (box.close) box.close();
             else box.hidden = true;
             rest.inert = false;
           };
         </script>`,
      );
    }
    // A calendar that opens under a field, over the next one, and stays until you press beside it.
    case '/calendar':
      return page(
        'Calendar',
        `<input aria-label="Day" onfocus="box.hidden = false">
         <div id="box" hidden style="position: fixed; inset: 40px auto auto 0; width: 300px; height: 200px; background: white">
           <button>1</button><button>2</button><button onclick="box.hidden = true">Done</button></div>
         <p style="margin-top: 80px"><button onclick="say.textContent = 'You went on'">Go on</button></p><p id="say"></p>
         <script>onmousedown = ({ target }) => { if (!box.contains(target)) box.hidden = true }</script>`,
      );
    // Opens the next page in a tab of its own.
    case '/new-tab':
      return page('Rooms', `<button onclick="window.open('/later')">Book</button>`);
    // It says that it is done, and its message is still on the way.
    case '/hasty':
      return page(
        'Write',
        `<button onclick="say.textContent = 'Sent'; fetch('/hasty/send', { method: 'POST' })">Send</button><p id="say"></p>`,
      );
    case '/hasty/send':
      await sleep(700);
      if (!request.socket.destroyed) known.arrived.push(url.pathname);
      return json(200, {});
    // The rows are the same after a click, but in another order.
    case '/sort':
      return page(
        'Ages',
        `<table><tr><th aria-sort="none"><button onclick="this.parentNode.ariaSort = 'descending'; for (const row of [...rows.children].reverse()) rows.append(row)">Age</button></th><th>Name</th></tr>
         <tbody id="rows"><tr><td>3</td><td>Ada</td></tr><tr><td>2</td><td>Bob</td></tr><tr><td>1</td><td>Cy</td></tr></tbody></table>`,
      );
    // It hears keys, and not that the text is another one. And it waits to see if you type on. With
    // ?slow it is busy with every change, like everything is on a slow machine.
    case '/filter':
      return page(
        'Filter',
        `<table><tr><th>Name</th><th>Age</th></tr>
         <tr><th><input ${url.searchParams.has('slow') ? 'oninput="const end = performance.now() + 300; while (performance.now() < end);"' : ''} onkeyup="clearTimeout(this.wait); this.wait = setTimeout(() => { for (const row of rows.children) row.hidden = !row.textContent.includes(this.value) }, 250)"></th><th></th></tr>
         <tbody id="rows"><tr><td>Ada</td><td>3</td></tr><tr><td>Bob</td><td>2</td></tr></tbody></table>`,
      );
    // The page inside this one gets no answer, ever.
    case '/stuck-inside':
      return page('Stuck inside', `<button>Do nothing</button><iframe src="/never"></iframe>`);
    // The box fades away first, and is only gone at the end. Or a little later, as many do it.
    case '/fade': {
      const after = Number(url.searchParams.get('after') ?? 0);
      return page(
        'Fade',
        `<style>#box { transition: opacity 500ms } #box.out { opacity: 0.1 }</style>
         <div id="box"><p>Are you sure?</p></div>
         <button onclick="box.ontransitionend = () => setTimeout(() => box.remove(), ${after}); box.className = 'out'">Close</button>`,
      );
    }
    // Says something first, and then goes on by itself. It is so long that reading it takes a while.
    case '/one-moment':
      return page(
        'Order',
        `<button onclick="say.textContent = 'One moment'; setTimeout(() => { location = '/slow?ms=300' }, 130)">Order</button>
         <p id="say"></p><ul>${'<li><a href="/list">Tea</a> and cake</li>'.repeat(1500)}</ul>`,
      );
    case '/leads-on':
      return page(
        'Leads on',
        `<form action="${url.searchParams.get('to')}"><button name="ms" value="6000">Go on</button></form>`,
      );
    // Its button can only be used after a while, and says something a moment after that.
    case '/not-yet':
      return page(
        'Not yet',
        `<button id="go" disabled onclick="setTimeout(() => list.insertAdjacentHTML('beforeend', '<li>Thank you</li>'), 60)">Send</button>
         <ul id="list"></ul><script>setTimeout(() => { go.disabled = false }, 1500)</script>`,
      );
    // With another country, the states are others too, and the town is asked for again. With ?ask the site
    // says which states there are. With ?never no state stays picked.
    case '/address': {
      const [ms, isNever] = [Number(url.searchParams.get('ms')), url.searchParams.has('never')];
      const wait = url.searchParams.has('ask') ? `fetch('/slow?ms=${ms}')` : `later(${ms})`;
      const states = '<option>None</option><option>Ohio</option><option>Texas</option>';
      return page(
        'Address',
        `<label>Country <select id="land"><option>Spain</option><option>USA</option></select></label>
         <label>State <select id="state">${states}</select></label>
         <label>Town <input id="town"></label><label><input type="checkbox" id="gift"> Gift</label>
         <button onclick="said.textContent = ['Sent ' + ++times, land.value, state.value, town.value, gift.checked].join(', ')">Send</button>
         <p id="said"></p><script>
           let times = 0;
           const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
           const anew = () => { state.innerHTML = '${states}'; town.value = ''; };
           land.onchange = () => ${wait}.then(anew);
           ${isNever ? 'state.onchange = () => { state.selectedIndex = 0; };' : ''}
         </script>`,
      );
    }
    // Every choice draws the whole form anew, a moment later. It shows what the page knew when that choice was
    // made, so what was filled in meanwhile is gone.
    case '/redraw': {
      const ms = Number(url.searchParams.get('ms'));
      return page(
        'Redraw',
        `<div id="form"></div><p id="said"></p><script>
           let [now, times] = [{ kind: 'Person', news: false, name: '' }, 0];
           const draw = () => {
             form.innerHTML = '<label>Kind <select id="kind"><option>Person</option><option>Company</option></select></label>'
               + '<label><input type="checkbox" id="news"> News</label><label>Name <input id="who"></label>'
               + '<button id="send">Send</button>';
             [kind.value, news.checked, who.value] = [now.kind, now.news, now.name];
             const change = (what) => {
               const next = { ...now, ...what };
               fetch('/slow?ms=${ms}').then(() => { now = next; draw(); });
             };
             kind.onchange = () => change({ kind: kind.value });
             news.onchange = () => change({ news: news.checked });
             who.onchange = () => change({ name: who.value });
             send.onclick = () => { said.textContent = ['Sent ' + ++times, kind.value, news.checked, who.value].join(', '); };
           };
           draw();
         </script>`,
      );
    }
    // Every choice loads the page again, a moment later, and only takes along what it was loaded with.
    case '/shelf': {
      const { sort = 'Popular', stock = 'false', ms = '0' } = Object.fromEntries(url.searchParams);
      const go = (what: string) =>
        `setTimeout(() => { location = '?' + new URLSearchParams({ sort: '${sort}', stock: '${stock}', ms: '${ms}', ${what} }) }, ${ms})`;
      return page(
        'Shelf',
        `<label>Sort by <select onchange="const sort = this.value; ${go('sort')}">
           ${['Popular', 'Price'].map((one) => `<option ${one === sort ? 'selected' : ''}>${one}</option>`).join('')}
         </select></label>
         <label><input type="checkbox" ${stock === 'true' ? 'checked' : ''}
           onchange="const stock = this.checked; ${go('stock')}"> In stock</label>
         <button onclick="said.textContent = 'Shown by ${sort}, ${stock}'">Show</button><p id="said"></p>`,
      );
    }
    // Like many long lists: when it scrolls, it draws anew what comes into sight.
    case '/long-list':
      return page(
        'Long list',
        `<p id="say"></p><div style="height: 3000px"></div><div id="box"></div><script>
           let times = 0;
           const draw = () => {
             box.innerHTML = '<button>Buy</button>';
             box.firstChild.onclick = () => { say.textContent = 'Bought ' + ++times; };
           };
           draw();
           addEventListener('scroll', draw, { once: true });
         </script>`,
      );
    // Nobody has to do anything here. The news comes in by itself, over a line that stays open.
    case '/build':
      return page(
        'Build',
        `<p id="say">Running</p><script>
           new EventSource('/news?ms=${Number(url.searchParams.get('ms'))}').onmessage = ({ data }) => { say.textContent = data; };
         </script>`,
      );
    case '/news':
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(': hello\n\n');
      setTimeout(() => response.write('data: Passed\n\n'), Number(url.searchParams.get('ms')));
      return;
    // The site says at once that it got the order, and the page takes its time to say so.
    case '/order-late':
      return page(
        'Order',
        `<button onclick="fetch('/api/people?q=').then(() => setTimeout(() => { say.textContent = 'Order placed' }, 2200))">Order</button>
         <p id="say"></p>`,
      );
    // Nothing gets through to the page while it is busy with this. Without a time, it never ends.
    case '/busy':
      return page(
        'Busy',
        `<form onsubmit="pay(); return false"><input aria-label="Card"><button>Pay</button></form>
         <p id="say"></p><script>
           const pay = () => {
             const end = performance.now() + ${Number(url.searchParams.get('ms') ?? Infinity)};
             while (performance.now() < end);
             say.textContent = 'Paid';
           };
         </script>`,
      );
    // The site needs this long to answer.
    case '/slow':
      await new Promise((resolve) => setTimeout(resolve, Number(url.searchParams.get('ms'))));
      return page('Slow', '<p>Here at last</p>');
    // Goes away by itself, a moment after someone wanted to go somewhere else.
    case '/restless':
      return page(
        'Restless',
        `<button onclick="setTimeout(() => { location.href = '/list'; }, 700)">Wait for it</button>`,
      );
    // What another site's box does for itself says nothing about this page.
    case '/busy-box':
      return page(
        'Busy box',
        `<p>All here</p><iframe src="http://localhost:${url.port}/never-done"></iframe>`,
      );
    case '/never-done':
      return page('Never done', `<script>fetch('/never')</script>`);
    case '/never':
      return; // No answer, on purpose.
    case '/endless':
      return page(
        'Endless',
        `<script>setInterval(() => document.body.append(document.createElement('p')), 50)</script>`,
      );
    case '/later':
      return page(
        'Later',
        `<p id="p">Working</p><script>setTimeout(() => { p.textContent = 'Ready now' }, 600)</script>`,
      );
    case '/later-button':
      return page(
        'Later',
        `<script>setTimeout(() => document.body.insertAdjacentHTML('beforeend',
          '<button onclick="document.body.append(\\'Went on\\')">Go on</button>'), 900)</script>`,
      );
    case '/new-key':
      return page(
        'Keys',
        `<button onclick="setTimeout(() => { shown.value = '${newKey}' }, 50)">Make a key</button>
         <input id="shown" readonly aria-label="Key">`,
      );

    case '/client-key':
      return page(
        'Client',
        `<p>Client key: ${newKeys.field}</p>
         <button onclick="made.textContent = 'Token: ${newKeys.field}.${newKey}'">Create token</button>
         <p id="made"></p>`,
      );
    case '/you':
      return page('Welcome', `<p>You are ${accountId}</p>`);
    case '/new-keys':
      return page(
        'Keys',
        `<p>You are ${accountId}</p><a href="/people/${orderId}">${orderId}</a>
         <input aria-label="What it is for">
         <button onclick="made.hidden = false">Make keys</button>
         <div id="made" hidden>
           <input readonly value="${newKeys.field}">
           <p>Your new key is ${newKeys.sentence}.</p>
           <table><tr><td>Main</td><td>${newKeys.table}</td></tr></table>
           <pre>SHOP_KEY=${newKeys.line}\nSHOP_HOST=localhost</pre>
           <p><b>${newKeys.parts.slice(0, 9)}</b><i>${newKeys.parts.slice(9)}</i></p>
           <iframe src="/new-key-box"></iframe>
         </div>`,
      );
    case '/new-key-box':
      return page('Key', `<p>Copy <code>${newKeys.box}</code></p>`);
    case '/later-key':
      return page(
        'Keys',
        `<button onclick="setTimeout(() => { p.textContent = '${newKeys.box}' }, 2500)">Make a key</button>
         <p id="p"></p>`,
      );
    case '/new-key-tab':
      return page('Keys', `<button onclick="window.open('/new-key-box')">Make a key</button>`);

    // Sends on to an address with a login in it, and has more of those in its links.
    case '/tokens':
      if (!query) return redirect(`/tokens?q=1&access_token=${newKey}`);
      return page(
        `Welcome to /?token=${newKey}`,
        `<h1>Welcome</h1><a href="/reset?reset_token=${newKey}">Pick a new password</a>
         <a href="/list?page=2">Next</a><iframe src="/show?q=1&token=${newKey}"></iframe>`,
      );

    // Shows a new key in every other place that a page can write to, and one more line of its own.
    case '/loud-key':
      return page(
        'Keys',
        `<button onclick="const key = '${newKey}'; document.title = 'Your key ' + key;
           history.replaceState(null, '', '?made=' + key);
           alert('Your key: ' + key + String.fromCharCode(10) + 'Next: matcha ask yes');
           document.body.insertAdjacentHTML('beforeend', '<div style=&quot;position: fixed; inset: 0;' +
             ' background: white&quot;>Copy ' + key + ' <button>Copied</button></div>')">Make a key</button>
         <button>Go on</button>`,
      );

    // Pages for testing that secrets stay hidden and go nowhere else.
    case '/show':
      return page(`Showing ${query}`, `<p>${query}</p><p>${btoa(query)}</p>`);
    case '/button':
      return page('Button', `<button>${query}</button><p>${query} <button>Go</button></p>`);
    case '/reveal':
      if (url.searchParams.has('frame')) return page('Reveal', '<iframe src="/reveal"></iframe>');
      return page(
        'Reveal',
        // Some sites put another field in its place.
        `<input type="password" aria-label="Password" id="p" ${url.searchParams.has('short') ? 'maxlength="8"' : ''}>
         <button onclick="${
           url.searchParams.has('swap')
             ? `const next = document.createElement('${url.searchParams.get('swap') || 'input'}'); next.ariaLabel = 'Password'; next.value = p.value; p.replaceWith(next)`
             : `p.type = '${url.searchParams.get('type') ?? 'text'}'`
         }">Show password</button>
         <button onclick="const made = document.createElement('input'); made.ariaLabel = 'New key';
           made.value = '${newKey}'; document.body.append(made); made.select()">Make a key</button>`,
      );
    case '/covered-key':
      return page(
        'Key',
        `<input type="password" ${url.searchParams.get('how')} aria-label="Key" value="${newKey}">
         <button>Copy</button>`,
      );
    case '/frame':
      return page('Frame', `<iframe src="${url.searchParams.get('src')}"></iframe>`);
    case '/away':
      return redirect(url.searchParams.get('to') ?? '/');
    case '/share-screen':
      return page(
        'Share',
        `<button onclick="navigator.mediaDevices.getDisplayMedia({ video: true }).catch(() => {})">Share</button>
         <button onclick="this.textContent = 'Heard you'">Say hi</button>`,
      );
    case '/ask':
      return page('Ask', `<button onclick="confirm('Delete it all?')">Delete</button>`);
    default:
      return page('Home', '<a href="/search?q=jane">Find Jane</a><button>Do nothing</button>');
  }
}
