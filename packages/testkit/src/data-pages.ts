import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const shop = {
  total: 2,
  books: [
    { id: 'b1', title: 'Good <b>Omens</b>', author: ['Pratchett', 'Gaiman'] },
    { id: 'b2', title: 'Mort &amp; more', author: ['Pratchett'] },
  ],
  access_token: 'tok-87654321',
};

/** What the site puts in a cookie, and what its own pages make of that. */
const csrf = { cookie: '"a%2Bb%3D"', value: 'a+b=' };

/** What nobody may see, and nobody may find out by asking either. */
export const keys = { field: 'kX7pQ2mN9rT4vW8zB3cD', token: 'sR6yH1cL5gD8jT2nV7wB', pin: 'kettle' };

/** More than can have a number each. Without signs, as those that are full of them can be missed on any page. */
export const MANY_KEYS = 600;
const manyKeys = Array.from({ length: MANY_KEYS }, (_, at) =>
  createHash('sha512').update(`key ${at}`).digest('base64').replaceAll(/\W/g, '').slice(0, 30),
);

/** How often each question lost its connection. */
const lostFor = new Map<string, number>();

interface Asked {
  url: URL;
  request: IncomingMessage;
  response: ServerResponse;
  page: (title: string, body: string, headers?: object) => void;
  redirect: (location: string) => void;
  json: (status: number, data: object) => void;
}

/** A shop that keeps its books apart from its pages, like most sites do. */
export function answerData({ url, request, response, page, redirect, json }: Asked) {
  const query = url.searchParams.get('q') ?? '';
  switch (url.pathname) {
    case '/data':
      return page(
        'Books',
        `<p id=list></p><script id="shop-state" type="application/json">{"shop":{"name":"Paper Moon"}}</script>
         <script>
           const headers = { 'x-app': 'web', 'x-csrf': '${csrf.value}' };
           fetch('/data/guarded?q=omens', { headers }).then((answer) => answer.json())
             .then(({ books }) => { list.innerHTML = books[0].title; });
           fetch('/data/post', { method: 'POST' });
         </script>`,
        { 'set-cookie': `csrf=${csrf.cookie}; Path=/` },
      );
    // Asks for more than anyone wants to remember, after what matters.
    case '/data/many':
      return page(
        'Many',
        `<script id="shop-state" type="application/json">{"shop":{"name":"Paper Moon"}}</script>
         ${Array.from({ length: 320 }, (_, at) => `<img src="/data/none?${at}">`).join('')}`,
      );
    case '/data/books':
      return json(200, shop);
    // The same for a spreadsheet. The second one only says that it is one.
    case '/data/books.csv':
    case '/data/odd.csv': {
      const rows = '\uFEFFid,Full title,note\nb1,"Good, Omens","Two\nlines"\nb2,Mort,\n';
      response.writeHead(200, { 'content-type': 'text/csv; header=present' });
      return void response.end(url.pathname === '/data/odd.csv' ? 'a,b\n1,2,3\n' : rows);
    }
    // Loses the connection twice, like a computer that changes to another network.
    case '/data/shaky': {
      const lost = (lostFor.get(query) ?? 0) + 1;
      lostFor.set(query, lost);
      return lost > 2 ? json(200, shop) : void request.socket.resetAndDestroy();
    }
    // Asks for its data ahead of time.
    case '/data/ahead':
      return page(
        'Ahead',
        `<link rel="preload" as="fetch" crossorigin href="/data/count">
         <p id=count></p><script>
           setTimeout(async () => {
             const answer = await fetch('/data/count');
             count.innerHTML = (await answer.json()).closed.toLocaleString('en');
           }, 100);
         </script>`,
      );
    case '/data/count':
      return json(200, { open: 7, closed: 18843 });
    case '/data/post':
      return json(200, { made: 'by a question that changes something' });
    // Wants to see its cookie twice, so that no other site can ask.
    case '/data/guarded': {
      const isOurs = request.headers['x-csrf'] === csrf.value;
      return isOurs ? json(200, shop) : json(403, { error: 'Where are you from?' });
    }
    // Says what it got.
    case '/data/echo': {
      const { host: _, ...headers } = request.headers;
      return json(200, { asked: `${request.method} ${request.url}`, headers });
    }
    case '/data/moved':
      return redirect(query);
    case '/data/www':
      return request.headers.host?.startsWith('www.')
        ? json(200, { host: 'www' })
        : redirect(`http://www.${request.headers.host}${request.url}`);
    case '/data/robots':
      return page('Just a moment...', '<script type="application/json">{"a":1}</script>');
    // Shows a key in a field, and has one more where only code looks.
    case '/data/keys':
      return page(
        'Keys',
        `<h1>API keys</h1><input name="key" readonly value="${keys.field}"><b data-token="${keys.token}">one</b>
         <input type="password" name="pin" value="${keys.pin}"><i data-kind="tea">green</i>
         <table><tr><td>${keys.field}</td><td>Mine</td></tr></table>`,
      );
    case '/data/many-keys':
      return page(
        'Keys',
        `<h1>API keys</h1><table><tr><th>Secret key</th></tr>
         ${manyKeys.map((one) => `<tr><td>${one}</td></tr>`).join('')}</table>`,
      );
    case '/data/words':
      return page('Our books', '<script>let a = 1;</script><p>Nothing to read</p>');
    case '/data/broken':
      return json(500, { error: 'Oh no', token: 'tok-55667788' });
  }
  response.writeHead(404);
  response.end();
}
