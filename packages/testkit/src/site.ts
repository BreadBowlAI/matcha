import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const people = ['Jane Doe', 'Janet Roe', 'Sam Poe'];

/** What the "new API key" page shows. */
export const newKey = 'kX7pQ2mN9rT4vW8zB3cD';

export interface TestSite {
  origin: string;
  host: string;
  /** Every request it got, as "GET /path". */
  seen: string[];
  close(): Promise<void>;
}

/**
 * A small fake website on this machine. Two of them on different ports count as two sites.
 * It has a login that uses a cookie with no end date, which Chromium forgets on restart.
 */
export async function startTestSite(): Promise<TestSite> {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    respond(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin: `http://${host}`,
    host,
    seen,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function respond(request: IncomingMessage, response: ServerResponse): Promise<void> {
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
      let form = '';
      for await (const chunk of request) form += chunk;
      const ok = new URLSearchParams(form).get('password') === 'correct horse';
      return ok
        ? redirect('/account', { 'set-cookie': 'session=yes; Path=/; HttpOnly' })
        : redirect('/login');
    }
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
      response.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ results: signedIn ? [{ name: 'Only for you' }] : [] }));
      return;

    // Pages that change without going anywhere.
    case '/list':
      return page(
        'List',
        `<ul id="items"><li>Milk</li><li>Bread</li></ul>
         <button onclick="setTimeout(() => { items.lastChild.remove();
           items.insertAdjacentHTML('beforeend', '<li>Eggs</li>'); }, 50)">Swap</button>
         <select aria-label="Size" onchange="picked.textContent = 'Size ' + value">
           <option>Small</option><option>Large</option></select><p id="picked"></p>
         <button disabled>Switched off</button>`,
      );
    // A menu, for a step that clicks what it says.
    case '/pick':
      return page(
        'Pick',
        '<i hidden>jan</i><a href="/search?q=jan"> Jan </a> <a href="/search?q=zzz">zzz</a>',
      );
    // Old rows are there already, and the new ones take a while.
    case '/slow':
      if (url.searchParams.has('q')) await new Promise((resolve) => setTimeout(resolve, 400));
      return page(
        'Slow',
        `<div class="hit"><a href="/p">${query ? found[0] : 'Old row'}</a></div>
         <a href="/slow?q=jan">Go there</a>
         <button onclick="fetch('/slow?q=jan').then((r) => r.text()).then((text) => {
           document.querySelector('.hit a').textContent = /Jane Doe/.exec(text)[0]; })">Load it</button>`,
      );
    // One person per page.
    case '/pages': {
      const at = Number(url.searchParams.get('at') ?? 0);
      const next = people[at + 1] ? `<a rel="next" href="/pages?at=${at + 1}">Next</a>` : '';
      return page('Pages', `<div class="hit"><a href="/p">${people[at]}</a></div>${next}`);
    }
    // Big web apps are busy for a while after everything has arrived, and then build the page.
    case '/heavy':
      return page(
        'Heavy',
        `<div id="list"></div><script>
          const add = (left) => { list.insertAdjacentHTML('beforeend', '<p>Part ' + left + '</p>');
            if (left > 1) setTimeout(add, 60, left - 1); };
          setTimeout(() => { const end = Date.now() + 500; while (Date.now() < end); add(5); });
        </script>`,
      );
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
    case '/new-key':
      return page(
        'Keys',
        `<button onclick="setTimeout(() => { shown.value = '${newKey}' }, 50)">Make a key</button>
         <input id="shown" readonly aria-label="Key">`,
      );

    // Pages for testing that secrets stay hidden and go nowhere else.
    case '/show':
      return page(`Showing ${query}`, `<p>${query}</p><p>${btoa(query)}</p>`);
    case '/reveal':
      return page(
        'Reveal',
        `<input type="password" aria-label="Password" id="p">
         <button onclick="p.type='text'">Show password</button>`,
      );
    case '/frame':
      return page('Frame', `<iframe src="${url.searchParams.get('src')}"></iframe>`);
    case '/away':
      return redirect(url.searchParams.get('to') ?? '/');
    case '/ask':
      return page('Ask', `<button onclick="confirm('Delete it all?')">Delete</button>`);
    default:
      return page('Home', '<a href="/search?q=jane">Find Jane</a><button>Do nothing</button>');
  }
}
