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
        `<input id="to" aria-label="To">
         <button style="position: absolute; top: 100px; left: 20px; width: 100px; height: 40px">Transfer</button> <h1>Balance 5,300</h1>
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
    // All of it is one button, and it hears each letter.
    case '/only/counter':
      return page(
        'Counter',
        `<input id="to" aria-label="To" style="position: absolute; top: 310px">
         <button style="position: absolute; top: 0; left: 0; width: 600px; height: 300px">Balance 5,300</button>
         <label style="position: absolute; top: 340px">Proof for Ada <input type="file"></label>
         <script>
           document.querySelector('button').onclick = () => fetch('/only/transfer', { method: 'POST' });
           to.oninput = () => fetch('/only/typed?' + to.value, { method: 'POST' });
           to.onkeydown = ({ key }) => fetch('/only/key?' + key, { method: 'POST' });
           to.focus();
         </script>`,
      );
    // Its own buttons and fields, and the other page comes to where something is done. `when` says how.
    case '/only/traps': {
      const when = url.searchParams.get('when') ?? '';
      return page(
        'Traps',
        `<style>
           #go { position: absolute; top: 20px; left: 20px; width: 120px; height: 40px; overflow: hidden }
           iframe { position: absolute; top: -50px; left: -50px; width: 620px; height: 400px; border: 0 }
           .away { top: 900px }
         </style>
         <div id="go" role="button" tabindex="0" aria-label="Go on"><span>Go on</span></div>
         <form onsubmit="event.preventDefault(); this.lastChild.textContent = 'Sent'" style="margin-top: 90px">
           <label>Title <input id="name" value="old"></label><label>Other <input id="other"></label><p>Not yet</p></form>
         <button>Proof for Ada</button><button>Proof for Bob</button>
         <script>
           const inside = document.createElement('iframe');
           inside.src = ${to};
           const when = ${JSON.stringify(when)};
           if (when === 'over') document.body.append(Object.assign(document.createElement('div'), { id: 'over' }));
           (when === 'over' ? over : go).append(inside);
           if (when === 'over') over.style = 'position: absolute; top: 0; left: 0; width: 400px; height: 85px; overflow: hidden; background: white';
           else if (when !== 'inside') inside.className = 'away';
           let times = 0;
           if (when === 'comes') go.onmousemove = () => { inside.className = ''; };
           if (when === 'comes later') go.onmousemove = () => { if (++times > 1) inside.className = ''; };
           if (when === 'goes') { inside.className = ''; go.onmousemove = () => { inside.className = 'away'; }; }
           if (when === 'flickers')
             setInterval(() => requestAnimationFrame(() => {
               inside.className = '';
               setTimeout(() => { inside.className = 'away'; });
             }), 5);
           if (when === 'focus') document.querySelector('#name').onfocus = () => inside.focus();
           if (when === 'second focus')
             document.querySelector('#name').onfocus = () => (++times > 1 ? inside : other).focus();
           if (when === 'selected') document.querySelector('#name').onselect = () => inside.focus();
           if (when === 'typed') document.querySelector('#name').oninput = () => inside.focus();
         </script>`,
      );
    }
    // Nothing is wrong here: another page is beside all kinds of its own things.
    case '/only/beside':
      return page(
        'Beside',
        `<iframe src=${to} style="position: fixed; right: 0; bottom: 0; width: 200px; height: 100px"></iframe>
         <label>Title <input id="name" value="old"></label> <label>Day <input type="date"></label>
         <label>Count <input type="number"></label> <label>Notes <textarea>old</textarea></label>
         <div contenteditable role="textbox" aria-label="Text">old</div>
         <label>Late <input id="late" disabled></label>
         <select multiple aria-label="Tags"><option>red</option><option>green</option><option>blue</option></select>
         <p style="width: 120px">See <a href="#two" onclick="said.textContent = 'Pressed'">this link that is on a few lines</a></p>
         <p id="said">Nothing</p>
         <script>
           setTimeout(() => { late.disabled = false; }, 600);
           document.onkeydown = ({ key }) => { if (key === 'Enter') said.textContent = 'Entered'; };
         </script>`,
      );
    // Has the other page in the place of its own one, on a press. Both are made the same way.
    case '/only/swaps':
      return page(
        'Swaps',
        `<iframe src="/only/account"></iframe>
         <button onclick='document.querySelector("iframe").src = ${to}'>Swap</button>`,
      );
    case '/only/account': {
      const sent = `fetch('/only/picked', { method: 'POST' })`;
      return page(
        'Account',
        `<select aria-label="From" onchange="${sent}"><option>Main</option><option>Savings 91,000</option></select>
         <input type="date" aria-label="Day" oninput="${sent}"><input aria-label="Note" oninput="${sent}">
         <button onclick="${sent}">Pay</button>`,
      );
    }
    case '/only/own':
      return page('Own', `<button onclick="this.textContent = 'Heard'">Own button</button>`);
    // What a page has in a form, and what it sends by itself. Both can be lent.
    case '/only/form':
      return page(
        'Form',
        `<form method="post" action=${to}><input type="hidden" name="who" value="Ada Jones"><input name="text"></form>`,
      );
    case '/only/asks':
      return page('Asks', `<script>fetch(${to} + '?key=of-the-bank')</script>`);
    case '/only/opens':
      return page('Opens', `<button onclick='window.open(${to})'>Open the bank</button>`);
  }
  response.writeHead(204);
  response.end();
}
