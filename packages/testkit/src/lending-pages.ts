import type { IncomingMessage, ServerResponse } from 'node:http';

/** How often each shop has changed its key. */
const changes = new Map<string, number>();
const keyOf = (shop: string) => `pK8sW2xZ7bN4vQ9tJ3mP${changes.get(shop) ?? 0}${shop}`;

interface Asked {
  url: URL;
  method: string;
  request: IncomingMessage;
  response: ServerResponse;
  sent: () => Promise<string>;
  page: (title: string, body: string) => void;
  redirect: (location: string) => void;
}

/**
 * A shop that has its search at another company, like many do. Only the code of its page has the key for
 * that, and says it in a header, in the address, and deep in what it sends.
 */
export async function answerLending(asked: Asked) {
  const { url, method, request, response, sent, page, redirect } = asked;
  const shop = url.searchParams.get('shop') ?? '';
  const key = keyOf(shop);
  const { origin = '', cookie = '', 'x-api-key': said } = request.headers;
  const answer = (status: number, data: object) => {
    const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    response.writeHead(status, { 'content-type': 'application/json', ...open });
    response.end(status === 204 ? '' : JSON.stringify(data));
  };
  switch (url.pathname.replace('/lending', '')) {
    case '/shops': {
      const at = url.searchParams.get('at') ?? '';
      return page(
        'Shops',
        `<p id="say"></p> <button id="save">Save</button>
        <script>
          const at = ${JSON.stringify(at)}, key = ${JSON.stringify(key)}, shop = ${JSON.stringify(shop)};
          const headers = { 'x-api-key': key, 'content-type': 'application/json', 'x-client-request-id': 'r' + Math.random() };
          const params = (query) => new URLSearchParams({ apiKey: key, query }).toString();
          const where = '?shop=' + shop + '&api_key=' + key;
          const find = async (query) => {
            const body = JSON.stringify({ requests: [{ index: 'shops', params: params(query) }] });
            const answer = await fetch(at + '/lending/find' + where, { method: 'POST', headers, body });
            say.textContent = 'Found ' + (await answer.json()).hits.length;
            fetch(at + '/lending/count' + where + '&filter=' + encodeURIComponent('{"in":"Paris"}'), { headers });
          };
          setTimeout(find, 200, '');
          save.onclick = () => fetch('/lending/save?shop=' + shop, { method: 'POST', headers: { 'x-api-key': key } });
        </script>`,
      );
    }
    case '/find': {
      if (method === 'OPTIONS') return answer(204, {});
      const [wanted] = JSON.parse(await sent()).requests;
      const params = new URLSearchParams(wanted.params);
      const keys = [said, url.searchParams.get('api_key'), params.get('apiKey')];
      if (keys.some((one) => one !== key)) return answer(403, { error: 'Who are you?' });
      const words = params.get('query') ?? '';
      const names = ['Tea & Co', 'Tea time', 'Paper Moon'].filter((name) => name.includes(words));
      return answer(200, { from: origin, cookie, hits: names.map((name) => ({ name })) });
    }
    case '/count': {
      if (method === 'OPTIONS') return answer(204, {});
      return said === key ? answer(200, { count: 3, apiKey: key }) : answer(401, {});
    }
    case '/save':
      return said === key ? answer(201, { saved: 'yes' }) : answer(403, { error: 'Who are you?' });
    // The old key is worth nothing from now on.
    case '/change':
      changes.set(shop, (changes.get(shop) ?? 0) + 1);
      return answer(200, {});
    case '/mine':
      return redirect('/lending/login');
  }
  return page('Sign in', '<input type="password" aria-label="Password">');
}
