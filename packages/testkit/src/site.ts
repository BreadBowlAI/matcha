import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const people = ['Jane Doe', 'Janet Roe', 'Sam Poe'];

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
      response.end(JSON.stringify({ results: found.map((name) => ({ name })), signedIn }));
      return;
    case '/api/private':
      response.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ results: signedIn ? [{ name: 'Only for you' }] : [] }));
      return;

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
