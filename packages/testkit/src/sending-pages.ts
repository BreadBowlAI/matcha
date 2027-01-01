import type { IncomingMessage, ServerResponse } from 'node:http';

/** What the site puts in a cookie, and wants to see again with everything that is sent to it. */
const CSRF = 'c5rfT0k3nF0rTh1sS1te';
/** Only the page has this one. */
const PAGE_KEY = 'pK8sW2xZ7bN4vQ9tJ3mPfR6y';
/** And this one only until it has a new one. */
const OLD_KEY = 'pK8sW2xZ7bN4vQ9tOLDkEy00';
const LONG_ID = '12345678901234567890';

interface Sent {
  url: URL;
  method: string;
  request: IncomingMessage;
  response: ServerResponse;
  sent: () => Promise<string>;
  page: (title: string, body: string, headers?: object) => void;
  json: (status: number, data: object) => void;
}

const notesPage = `
  <input id="note" aria-label="Note"> <p id="say"></p>
  <button id="add">Add</button> <button id="keyed">Add with a key</button>
  <button id="filed">Add as a file</button> <button id="asked">Ask</button>
  <button id="liked">Like</button>
  <form method="post" action="/sending/form">
    <input name="text" aria-label="Form note"><input type="hidden" name="token" value="${CSRF}">
    <input type="checkbox" name="to" value="a" checked><input type="checkbox" name="to" value="b" checked>
    <button>Send the form</button>
  </form>
  <script>
    const send = async (path, body, headers) => {
      const answer = await fetch('/sending' + path, { method: 'POST', body, headers });
      say.textContent = 'Said ' + answer.status + ' to ' + note.value;
    };
    const json = { 'content-type': 'application/json' };
    const query = 'mutation Add($text: String) {\\n  add(text: $text){id}\\n}';
    add.onclick = () => send('/add', '{"list":${LONG_ID},"text":' + JSON.stringify(note.value) + ',"loud":false}',
      { ...json, 'x-csrf': '${CSRF}', 'x-app': 'web' });
    keyed.onclick = () => send('/echo', JSON.stringify({ text: note.value }), { ...json, authorization: 'Bearer ${PAGE_KEY}' });
    liked.onclick = async () => {
      const answer = await fetch('/sending/empty?like=7', { method: 'PUT', headers: { 'x-csrf': '${CSRF}' } });
      say.textContent = 'Liked ' + answer.status;
    };
    asked.onclick = () => send('/echo', JSON.stringify({ query, variables: { text: note.value } }), json);
    filed.onclick = () => {
      const form = new FormData();
      form.append('text', note.value);
      send('/echo', form);
    };
  </script>`;

/** Many apps get a new key each time that they open. */
const renewedPage = `
  <button id="add">Add with a new key</button> <button id="patch">Change it</button> <p id="say"></p>
  <script>
    const send = (key, text) => fetch('/sending/echo', { method: 'POST', body: JSON.stringify({ text }),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key } });
    send('${OLD_KEY}', 'Hello').then(() => (say.textContent = 'Ready'));
    patch.onclick = () => fetch('/sending/echo', { method: 'PATCH', headers: { 'content-type': 'application/json-patch+json' },
      body: '[{"op":"add","path":"/text","value":"Cut hedge"}]' }).then(() => (say.textContent = 'Said Cut hedge'));
    add.onclick = () => send('${PAGE_KEY}', 'Mow lawn').then(() => (say.textContent = 'Said Mow lawn'));
  </script>`;

/** Longer than what is left of a line that is cut. */
export const LONG_SECRET = 'correct-horse-Battery9-staple-Quux';

/** A site that can be told things. It answers in all the ways that sites do. */
export async function answerSent({ url, method, request, response, sent, page, json }: Sent) {
  const to = url.searchParams.get('to') ?? '';
  const isSending = method !== 'GET';
  const text = isSending ? await sent() : '';
  const answer = (status: number, headers: Record<string, string>, body = '') => {
    response.writeHead(status, headers);
    response.end(body);
  };
  switch (url.pathname.replace('/sending', '')) {
    case '/notes':
      return page('Notes', notesPage, { 'set-cookie': `csrf=${CSRF}; Path=/` });
    case '/renewed':
      return page('Notes', renewedPage);
    // Wants to see its cookie twice, so that no other site can send anything.
    case '/add': {
      if (request.headers['x-csrf'] !== CSRF) return json(403, { error: 'Where are you from?' });
      return json(201, { note: { id: 'n1', text: JSON.parse(text).text }, key: 'tok-87654321' });
    }
    case '/key':
      return answer(303, { location: '/sending/keyed' });
    case '/keyed':
      return page('Saved', `<h1>Your pass</h1><p>It is ${LONG_SECRET}</p>`);
    // Takes it, and then shows what came of it.
    case '/form':
      return answer(303, { location: '/sending/done' });
    case '/done':
      return page('Your notes', '<script type="application/json">{"notes":2}</script>');
    // Says what it got.
    case '/echo': {
      const { host, origin, accept, 'content-type': type, 'x-app': app } = request.headers;
      const site = request.headers['sec-fetch-site'];
      return json(200, {
        asked: `${method} ${url.pathname}`,
        host,
        origin,
        accept,
        type,
        app,
        site,
        text,
      });
    }
    // Sends it on, to be sent again or to be looked at.
    case '/on':
      return answer(Number(url.searchParams.get('with')), { location: to });
    case '/www':
      return request.headers.host?.startsWith('www.')
        ? json(200, { asked: `${method} www`, text })
        : answer(301, { location: `http://www.${request.headers.host}${request.url}` });
    case '/lost':
      return void request.socket.resetAndDestroy();
    case '/half':
      response.writeHead(201, { 'content-length': 100 });
      response.write('{"a":');
      return void setTimeout(() => request.socket.destroy(), 50);
    case '/made':
      return json(201, { note: { id: 7, by: 'ada', url: '/sending/notes/7?key=tok-1' }, ok: true });
    case '/changed':
      return json(200, {
        ...{ id: 7, name: 'Tea', token: 'tok-55667788', open: false, by: 'ada' },
        note: `Rotate the password of the build machine at the end of the week. It is ${LONG_SECRET} now`,
      });
    // The first of three has nothing in it, and Playwright does not see what is in the others.
    case '/cart':
      return page(
        'Cart',
        `<button id="fill">Fill it</button><script>
          fill.onclick = async () => {
            const headers = { 'content-type': 'application/json' };
            const say = (body) => fetch('/sending/echo?cart', { method: 'POST', headers, body });
            await say();
            await say(new Blob(['{"add":"Green tea"}']));
            await say(new Blob(['{"remove":"Blue cup"}']));
            document.title = 'All of it';
          };
        </script>`,
      );
    case '/empty':
      return answer(204, {});
    case '/ok':
      return answer(200, { 'content-type': 'text/plain' }, 'OK, thanks');
    case '/no':
      return json(200, { ok: false, why: 'Not today', token: 'tok-55667788' });
    case '/broken':
      return json(500, { error: 'Oh no' });
    case '/robots':
      return page('Just a moment...', '');
  }
  return answer(404, {});
}
