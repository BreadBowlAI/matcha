import type { ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

interface Asked {
  url: URL;
  response: ServerResponse;
  page: (title: string, body: string) => void;
}

/** Pages that say little about what is on them. People see it, and use a mouse. */
export async function answerPointing({ url, response, page }: Asked): Promise<void> {
  const query = url.searchParams.get('q') ?? '';
  switch (url.pathname) {
    // Like in an editor or over a film: its buttons are only there while the mouse moves.
    case '/pointing/quiet':
      return page(
        'Quiet',
        `<style>header { transition: opacity 0.1s } .quiet { opacity: 0; pointer-events: none }</style>
         <header><button onclick="say.textContent = 'Updated: ' + field.value">Update</button></header>
         <label>Title <input id="field"></label><p id="say"></p>
         <div style="pointer-events: none"><button>Archive</button></div>
         <script>
           const top1 = document.querySelector('header');
           field.addEventListener('input', () => top1.classList.add('quiet'));
           addEventListener('mousemove', () => top1.classList.remove('quiet'));
         </script>`,
      );
    // Everything here can be pressed but the last ones, and nothing says so. It also tells if anything
    // on the page is not as the site made it.
    case '/pointing/unsaid':
      return page(
        'Unsaid',
        `<style>.word { color: blue; cursor: pointer } i { display: inline-block; width: 16px; height: 16px;
           background-image: linear-gradient(red, blue) }</style>
         <div>Read the <span class="word" onclick="say.textContent = 'Terms'">terms</span> before you go on.</div>
         <section>Ada Low <i class="like"></i> <i class="fa-solid fa-trash-2"></i></section>
         <section>Sam Poe <i class="like"></i> <i class="fa-solid fa-trash-2"></i></section>
         <div style="cursor: pointer"><div id="reply">Reply</div><div id="forward">Forward</div></div>
         <div id="react">Follow</div>
         <button id="svg"><svg class="lucide lucide-arrow-left" width="16" height="16"></svg></button>
         <div id="all">Any of <b>this text</b></div>
         <div id="long">${'Many words that only close a menu when they are pressed. '.repeat(3)}</div>
         <p id="say"></p><p id="changed">As it was</p>
         <script>
           for (const one of document.querySelectorAll('i')) {
             one.addEventListener('click', () => (say.textContent = one.className + ' ' + one.parentElement.textContent.trim()));
           }
           for (const one of [reply, forward, document.querySelector('#svg')]) {
             one.addEventListener('click', () => (say.textContent = one.id));
           }
           react.__reactProps$x1 = { onClick: () => (say.textContent = 'Followed') };
           document.addEventListener('click', ({ target }) => target.__reactProps$x1?.onClick());
           long.addEventListener('click', () => {});
           const isSame = () => !document.querySelector('[role], [aria-label]') && /native code/.test(Element.prototype.getAttribute);
           new MutationObserver(() => {
             if (!isSame()) changed.textContent = 'Someone was here';
           }).observe(document.body, { attributes: true, childList: true, subtree: true });
         </script>`,
      );
    // Three dots that open a menu. The words are all in the menu, and nobody sees those yet.
    case '/pointing/dots': {
      const dots = '<svg class="svg octicon-kebab-horizontal" width="16" height="16"></svg>';
      const menu =
        '<div class="menu" hidden><div role="menuitem"><i class="fa-pencil"></i> Edit</div><div role="menuitem">Quote</div></div>';
      return page(
        'Dots',
        `<style>[role=menu] { display: inline-block }</style>
         <div class="opens" role="menu" tabindex="0" aria-expanded="false">${dots}${menu}</div>
         <button class="opens" aria-haspopup="menu">${dots}${menu}</button>
         <div role="menu" tabindex="0" aria-expanded="false"><svg width="16" height="16"></svg>${menu}</div>
         <div role="menu" tabindex="0" aria-expanded="false"><b>Sort</b>${menu}</div>
         <div role="menu" aria-expanded="false" style="width: 0; overflow: hidden">${dots}${menu}</div>
         <script>
           for (const one of document.querySelectorAll('.opens')) {
             one.onclick = () => {
               one.querySelector('.menu').hidden = false;
               if (one.ariaExpanded) one.ariaExpanded = 'true';
             };
           }
         </script>`,
      );
    }
    // An icon that is another picture while the mouse is over it, and that one takes a moment to come.
    case '/pointing/late-icon':
      return page(
        'Late icon',
        `<style>#like { content: url("/pointing/picture?color=red"); height: 14px }
           #like:hover { content: url("/pointing/picture?color=blue&ms=30") }</style>
         <div onclick="say.textContent += event.target.id || 'beside. '"><span id="like" title="Like" style="cursor: pointer"></span></div>
         <p id="say">Pressed: </p>`,
      );
    // Buttons that only look as if nobody can press them: one for a moment, and the other one always.
    case '/pointing/grey':
      return page(
        'Grey',
        `<input id="title" aria-label="Title"> <button class="disabled" id="save">Save</button> <button class="disabled" id="more">More</button>
         <p id="say">Pressed: </p>
         <script>
           title.oninput = () => setTimeout(() => save.classList.remove('disabled'), 400);
           save.onclick = () => { if (save.className !== 'disabled') say.textContent += 'save. '; };
           more.onclick = () => { say.textContent += 'more. '; };
         </script>`,
      );
    // Places to write in, the way that five editors have them. None of them says that it is a field.
    case '/pointing/editors':
      return page(
        'Editors',
        `<main contenteditable="false"><p role="document" aria-label="Empty block" contenteditable="true"></p>
           <span style="cursor: pointer" onclick="say.textContent = 'Added'">Add one</span></main>
         <div contenteditable data-placeholder="Write a note"><p><br></p></div>
         <div contenteditable="plaintext-only"><p data-placeholder="Tell your story"><br></p></div>
         <h2 contenteditable="true" title="Name of the page">Old name</h2>
         <table><tr><th>Price</th></tr><tr><td contenteditable="true">12.50</td></tr></table>
         <p id="say"></p>`,
      );
    case '/pointing/picture':
      await sleep(Number(url.searchParams.get('ms') ?? 0));
      response.setHeader('content-type', 'image/svg+xml');
      response.end(
        `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14"><rect width="14" height="14" fill="${url.searchParams.get('color')}"/></svg>`,
      );
      return;
    // Buttons that only show with a color which one is picked, and one that does nothing at all.
    case '/pointing/sizes':
      return page(
        'Sizes',
        `<div id="sizes"><button class="size size--active">Small</button> <button class="size not-active">Large</button></div>
         <button>Do nothing</button> <button onclick="this.style.color = 'red'">Turn red</button> <a href="#" onclick="return false">Help</a>
         <script>
           for (const one of sizes.children) {
             one.onclick = () => {
               for (const other of sizes.children) other.className = other === one ? 'size size--active' : 'size not-active';
             };
           }
         </script>`,
      );
    // The browser only sends it when all is right, and leads people to what is not. The other one says it itself.
    case '/pointing/form':
      return page(
        'Form',
        `<form id="own"><label>Name <input name="name" required></label> <label>Mail <input name="mail" type="email"></label>
           <input name="color" placeholder="#c320f6" required><button>Save</button></form>
         <form id="theirs" novalidate><label>Note <input name="note" required></label><button>Send</button></form><p id="said"></p>
         <script>
           own.onsubmit = () => {
             said.textContent = 'Saved ' + own.color.value;
             own.reset();
             own.elements.name.focus();
             own.checkValidity();
             return false;
           };
           theirs.onsubmit = () => {
             said.textContent = theirs.checkValidity() ? 'Sent' : 'A note is missing';
             return false;
           };
         </script>`,
      );
    // Cards that go from one list to the other, in the browser's own way, and a slider that a site made itself.
    case '/pointing/board':
      return page(
        'Board',
        `<style>ul { width: 200px; min-height: 120px; float: left } li { height: 30px }
           #bar { clear: both; position: relative; width: 200px; height: 20px; background: silver }
           #knob { position: absolute; width: 20px; height: 20px; background: blue }</style>
         <ul id="todo"><h2>To do</h2><li draggable="true">Buy tea</li><li draggable="true">Write cards</li></ul>
         <ul id="done"><h2>Done</h2></ul>
         <div id="bar"><div id="knob" title="Volume"></div></div><p id="say">0</p>
         <script>
           let held;
           addEventListener('dragstart', (event) => { held = event.target; event.dataTransfer.setData('text/plain', held.textContent); });
           for (const list of [todo, done]) {
             list.addEventListener('dragover', (event) => event.preventDefault());
             list.addEventListener('drop', (event) => { event.preventDefault(); list.append(held); });
           }
           knob.addEventListener('pointerdown', (down) => {
             knob.setPointerCapture(down.pointerId);
             const start = down.clientX - knob.offsetLeft;
             knob.onpointermove = (move) => {
               knob.style.left = Math.max(0, Math.min(180, move.clientX - start)) + 'px';
               say.textContent = knob.offsetLeft;
             };
             knob.onpointerup = () => (knob.onpointermove = null);
           });
         </script>`,
      );
    // Says where it was pressed, and along which way something was drawn.
    case '/pointing/paper':
      return page(
        'Paper',
        `<style>body { margin: 0 } h1 { display: none }</style><canvas id="paper" width="600" height="300" style="display: block"></canvas>
         <p id="say">Nothing</p>
         <script>
           let way;
           paper.onmousedown = ({ clientX, clientY }) => (way = [[clientX, clientY]]);
           paper.onmousemove = ({ clientX, clientY }) => way?.push([clientX, clientY]);
           paper.onmouseup = ({ clientX, clientY }) => {
             const highest = Math.min(...way.map(([, y]) => y));
             say.textContent = way.length < 3 ? 'Pressed ' + clientX + ' ' + clientY
               : 'Drawn from ' + way[0] + ' to ' + [clientX, clientY] + ' over ' + highest;
             way = undefined;
           };
         </script>`,
      );
    // Has a key on it, a field for text, and another site.
    case '/pointing/key':
      return page(
        'Key',
        `<style>body { margin: 0; font: 20px/40px monospace } h1 { display: none } * { margin: 0 } p, textarea, iframe { display: block; height: 40px; width: 600px; border: 0; padding: 0 }</style>
         <p id="key">${query}</p><textarea aria-label="Notes"></textarea>
         <iframe src="${url.searchParams.get('other')}/pointing/other"></iframe>
         <button onclick="getSelection().setBaseAndExtent(key.firstChild, 0, key.firstChild, 9)">Mark half</button>`,
      );
    case '/pointing/other':
      return page('Other', '<textarea aria-label="Chat" style="width: 500px"></textarea>');
    default:
      return page('Nothing here', '');
  }
}
