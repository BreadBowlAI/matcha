import type { ServerResponse } from 'node:http';
import { colours, pictureOf } from './colours.ts';

export const jane = { email: 'jane.doe@example.com', phone: '(555) 010-0199', number: 5550100199 };

interface Asked {
  url: URL;
  response: ServerResponse;
  page: (title: string, body: string) => void;
}

const STYLE = `<style>
  body { margin: 0; font: 16px monospace } h1 { font-size: 16px }
  img, .back { width: 100px; height: 100px; display: block }
  .bar { position: sticky; top: 0; height: 60px; background: #${colours.bar}; z-index: 5 }
  .slides { width: 150px; height: 100px; overflow: hidden; white-space: nowrap }
  .slides img { display: inline-block }
  .sign { width: 40px; height: 40px; background-image: url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><rect width="40" height="40" fill="%23${colours.sign}"/></svg>') }
  dialog { background: #${colours.dialog}; border: 0; padding: 0; margin: 0; width: 600px; height: 700px }
</style>`;

/** Pages about people, with all that some would rather not show. */
export function answerPeople({ url, response, page }: Asked) {
  const query = url.searchParams.get('q') ?? '';
  const send = (type: string, body: string | Buffer, shown = '') => {
    response.writeHead(200, {
      'content-type': type,
      ...(shown && { 'content-disposition': shown }),
      'content-length': Buffer.byteLength(body),
    });
    response.end(body);
  };
  const picture = /^\/people\/pic\/(\w+)(\.png)?$/.exec(url.pathname)?.[1];
  if (picture) {
    return send('image/png', pictureOf(colours[picture as keyof typeof colours]));
  }
  switch (url.pathname) {
    case '/people':
      return page(`Write to ${jane.email}`, `${STYLE}${FEED}`);
    // The photo is in no link here.
    case '/people/jane':
      return page('Jane', `${STYLE}<img src="/people/pic/face"><p>Jane, a baker</p>`);
    case '/people/dialog':
      return page('Dialog', `${STYLE}${FEED}<dialog>Sure?</dialog>${OPEN}`);
    case '/people/moving':
      return page('Moving', `${STYLE}${MOVING}`);
    // The page moves it by itself, and it is never where anybody would think. Below it is something else.
    case '/people/jumping':
      return page(
        'Jumping',
        `${STYLE}<div class=room><img src="/people/pic/face"></div><div class=bar></div>
         <style>.room { position: relative; height: 100px; overflow: hidden } .room img { position: absolute }</style>
         <script>
           const face = document.images[0];
           let count = 0;
           const jump = () => { face.style.left = (++count * 397) % 1100 + 'px'; };
           setInterval(jump, ${Number(url.searchParams.get('every') ?? 7)}); jump();
         </script>`,
      );
    // The photo is on another website, and nothing in its address says that it is one.
    case '/people/far':
      return page('Far', `${STYLE}<a href="/x"><img src="${query}/people/pic/face"></a>`);
    case '/people/frame':
      return page(
        'Frame',
        `${STYLE}<p>Before</p><iframe src="${query}" width=300 height=300 style="margin: 40px; border: 9px solid #${colours.sign}; padding: 11px"></iframe>`,
      );
    // Like the ones that ask about cookies: in front of everything, and most of it lets it through.
    case '/people/over':
      return page(
        'Over',
        `${STYLE}<div class=bar></div><iframe src="${query}" style="position: fixed; inset: 0; width: 100%; height: 100%; border: 0"></iframe>`,
      );
    case '/people/drawn':
      return page(
        'Drawn',
        `${STYLE}<canvas width=100 height=100></canvas><img src="/people/pic/post">`,
      );
    case '/people/alert':
      return page('Alert', `<button onclick="alert('Write to ${jane.email}')">Tell</button>`);
    case '/people/all':
      return send(
        'application/json',
        JSON.stringify([
          { id: 7, name: 'Jane', email: jane.email },
          { id: 8, name: 'Bob', email: `bob-${jane.email}` },
        ]),
      );
    case '/people/api':
      return send(
        'application/json',
        JSON.stringify({
          ...{ name: 'Jane', email: jane.email, phoneNumber: jane.number, id: 123456789012 },
          photo: `${url.origin}/people/pic/face.png`,
        }),
      );
    case '/people/list.csv':
      return send(
        'text/csv',
        `name,email\nJane,${jane.email}\n`,
        'attachment; filename="list.csv"',
      );
    case '/people/inbox':
      return page('Inbox', `<a href="/people/letter?from=${jane.email}">${jane.email}</a>`);
    case '/people/letter':
      return page('Letter', '<p>A letter about bread</p>');
    case '/people/photo':
      return send('image/png', pictureOf(colours.face), 'attachment; filename="photo.png"');
    case '/people/packed':
      return send('application/zip', Buffer.from([80, 75, 3, 4, 0, 255]), 'attachment');
  }
  response.writeHead(404);
  response.end();
}

const OPEN = `<script>document.querySelector('dialog').showModal()</script>`;

const FEED = `
<div class=bar><button>Menu</button></div>
<a href="/people/jane"><img src="/people/pic/face" alt="Photo of Jane"></a>
<p>Jane Doe, <a href="mailto:${jane.email}">${jane.email}</a>, call ${jane.phone}</p>
<p>Order 123456789012 of 2026-12-26</p>
<img src="/people/pic/post.png" alt="A boat">
<div class=back style="background-image: url(/people/pic/back)"></div>
<div class=slides>${'<img src="/people/pic/slide">'.repeat(6)}</div>
<div class=sign></div>
<label>Mail <input></label><button onclick="told.textContent = 'Now ' + document.querySelector('input').value + ' and ${jane.email}'">Send</button>
<p id=told></p>
<button onclick="fetch('/people/api')">Load</button>
<a href="/people/list.csv">List</a> <a href="/people/photo">Photo</a>
<div style="height: 3000px"></div>`;

const MOVING = `<style>
  @keyframes go { from { transform: translateX(0) } to { transform: translateX(500px) } }
  img { animation: go 1s linear infinite alternate }
</style><img src="/people/pic/face">`;
