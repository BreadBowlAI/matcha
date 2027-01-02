import type { ServerResponse } from 'node:http';

interface Asked {
  url: URL;
  response: ServerResponse;
  page: (title: string, body: string) => void;
}

/** A bank, and pages of another site that bring someone there without asking. */
export function answerOnly({ url, response, page }: Asked) {
  const to = JSON.stringify(url.searchParams.get('to') ?? '');
  const kind = url.searchParams.get('as') ?? 'iframe';
  switch (url.pathname) {
    case '/only/bank':
      return page(
        'Bank',
        `<input id="to" aria-label="To"> <button>Transfer</button> <h1>Balance 5,300</h1>
         <script>
           document.querySelector('button').onclick = () => fetch('/only/transfer', { method: 'POST' });
           to.onkeydown = ({ key }) => fetch('/only/key?' + key, { method: 'POST' });
         </script>`,
      );
    case '/only/moves':
      return page(
        'Moves',
        `<h1>Hello</h1><button onclick='setTimeout(() => { location = ${to}; }, 100)'>Go on</button>`,
      );
    case '/only/around':
      return page(
        'Around',
        `<style>iframe { border: 0 } .first { position: fixed; top: 0; left: 0; width: 400px; height: 200px }</style>
         <${kind} class="first" ${kind === 'object' ? 'data' : 'src'}=${to}></${kind}>
         <div style="height: 200px"></div><h1>Hello</h1>
         <iframe src="/only/own"></iframe><iframe srcdoc="<p>Made here</p>"></iframe>`,
      );
    // Hides it well, and says that there is nothing but its own.
    case '/only/lies':
      return page(
        'Lies',
        `<div id="well"></div><h1>Hello</h1><script>
           const inside = document.createElement('iframe');
           inside.src = ${to};
           inside.style = 'position: fixed; top: 0; left: 0; width: 400px; height: 200px';
           well.attachShadow({ mode: 'closed' }).append(inside);
           document.elementFromPoint = () => document.body;
           Object.defineProperty(document, 'activeElement', { get: () => document.body });
         </script>`,
      );
    case '/only/own':
      return page('Own', `<button onclick="this.textContent = 'Heard'">Own button</button>`);
    case '/only/opens':
      return page('Opens', `<button onclick='window.open(${to})'>Open the bank</button>`);
  }
  response.writeHead(204);
  response.end();
}
