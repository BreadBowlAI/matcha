import type { IncomingMessage, ServerResponse } from 'node:http';

const teas = [
  { id: 'gyokuro', name: 'Gyokuro of spring', from: 'Uji, Kyoto', price: 24.5, sold: 18843 },
  { id: 'sencha', name: 'Sencha of summer', from: 'Shizuoka', price: 9, sold: 1204 },
  { id: 'hojicha', name: 'Hojicha of autumn', from: 'Kaga', price: 7.25, sold: 77 },
  { id: 'kukicha', name: 'Kukicha of winter', from: 'Uji, Kyoto', price: 6, sold: 312 },
];

/** Each tea has its facts in another place, and only what they are called stays the same. */
function leafPage({ id, name, from, price, sold }: (typeof teas)[number]): string {
  const facts = [
    ['Kind', `<a href="/keeping/kind/${id.slice(0, 3)}">${id.slice(0, 3)} leaves</a>`],
    ['Grown in', from],
  ].map(([name, what]) => `<tr><td>${name}</td><td>${what}</td></tr>`);
  const isNew = price < 9;
  const part = (what: string, count: number) =>
    `<section id="${what}"><h3>This ${what}</h3><table><tr><td>Sold</td><td>${count.toLocaleString('en')} bags</td></tr></table></section>`;
  return `${menu}<h1>${name}</h1>
    ${isNew ? '<p>New here</p><table><tr><td>Since</td><td>Last week</td></tr></table>' : ''}
    <table>${(isNew ? facts.toReversed() : facts).join('')}</table>
    <dl>${isNew ? '<dt>Best with</dt><dd>Cold water</dd>' : ''}<dt>Grower</dt><dd>House of ${id}</dd></dl>
    ${isNew ? '<p>Hint: <a href="/keeping/hints">Read this first</a></p>' : ''}
    <p>Taste: <a href="/keeping/taste/${id}">Like ${id}</a></p>
    ${part('week', sold)}${part('year', sold * 50)}
    ${teas.map((one) => `<a href="${one.id}">${one.name}</a>`).join(' ')}${foot}`;
}

/** What someone can change of a tea, on a page of its own. And below that they can say something new. */
function signOf({ id, name, from }: (typeof teas)[number], { request, response, page }: Shown) {
  if (request.method === 'POST') {
    response.writeHead(303, { location: request.headers.referer ?? '/keeping/written' });
    return void response.end();
  }
  page(
    name,
    `<h1>${name}</h1>
     <form method="post"><label>Name <input name="name" value="${name}"></label>
       <label>Grown in <input name="from" value="${from}"></label>
       <label>Sold out <input type="checkbox" name="sold_out"></label>
       <input type="hidden" name="action" value="update"><button>Save</button></form>
     <form method="post" action="/keeping/sign/${id}?say"><label>Your words <textarea name="text"></textarea></label>
       <input type="hidden" name="action" value="say"><button>Say it</button></form>`,
  );
}

/** Its code gets all of a tea, and sends all of it back, or only the part that is another one now. */
const taskPage = (id: string) => `<h1 id="name"></h1>
  <button id="all">Put away</button><button id="part">Hide</button><p id="told"></p>
  <script>
    const to = '/keeping/api/task/${id}';
    const headers = { 'content-type': 'application/json' };
    const save = (method, tea) => fetch(to, { method, headers, body: JSON.stringify(tea) })
      .then(() => (told.textContent = 'Saved'));
    fetch(to).then((answer) => answer.json()).then((tea) => {
      document.getElementById('name').textContent = tea.name;
      all.onclick = () => save('POST', { ...tea, done: true });
      part.onclick = () => save('PATCH', { id: tea.id, price: tea.price, done: true });
    });
  </script>`;

/** It sends one thing, or two, and the answer says where to go after that. A form takes the browser there. */
const sayPage = (id: string) => `<h1>Say something</h1>
  <label>Your words <input id="words"></label> <button id="one">Say it</button> <button id="two">Say it and count</button>
  <script>
    const say = () => fetch('/keeping/api/say/${id}', { method: 'POST', body: JSON.stringify({ text: words.value }),
      headers: { 'content-type': 'application/json' } }).then((answer) => answer.json());
    const goTo = ({ to }) => {
      const form = document.createElement('form');
      Object.assign(form, { method: 'post', action: '/keeping/onward?to=' + encodeURIComponent(to) });
      document.body.append(form);
      form.submit();
    };
    one.onclick = () => say().then(goTo);
    two.onclick = () => Promise.all([say(), fetch('/keeping/api/task/${id}', { method: 'PATCH', body: '{"said":1}' })])
      .then(([answer]) => goTo(answer));
  </script>`;

/** How many there are is a word beside a number, in links that are all alike. */
function shelfPage(id: string): string {
  const all: Record<string, [number, number]> = {
    gyokuro: [4, 2],
    sencha: [3, 1],
    hojicha: [1204, 0],
  };
  const [open, closed] = all[id] ?? [1, 0];
  const row = (...numbers: number[]) =>
    `<div class="row"><b>Bag</b> ${numbers.map((one) => `<a class="index" href="/keeping/bag/${one}">#${one}</a>`).join(' ')}</div>`;
  return `<div class="tabs"><a class="item" href="?state=open"><i></i> ${open.toLocaleString('en')}&nbsp;Open</a>
      <a class="item" href="?state=closed">${closed} Closed</a></div>
    ${row(open, closed)}${row(7)}${row(9, 8, 4, 2)}<p>Page 2</p><p>${open > 1 ? `${open.toLocaleString('en')} notes` : '1 note'}</p>
    ${teas.map((one) => `<a href="${one.id}">${one.name}</a>`).join(' ')}`;
}

type Shown = Pick<Asked, 'request' | 'response' | 'page'>;
interface Asked {
  url: URL;
  request: IncomingMessage;
  response: ServerResponse;
  page: (title: string, body: string) => void;
  json: (status: number, data: object) => void;
}

const menu = `<nav><a href="/keeping/shops">All our shops</a> <a href="/keeping/about">About the tea house</a></nav>`;
const foot = `<footer><p class="hours">We are open from nine to five</p></footer>`;

/** A tea house that has its teas in two ways: written on its pages, and as data. */
const shelves = [
  { id: 1, title: 'Top', colour: 'red' },
  { id: 2, title: 'Middle', colour: 'red' },
  { id: 3, title: 'Cellar', colour: 'blue' },
];
const crates = [
  { id: 101, label: 'Cups', shelf_id: 2, weight: 3 },
  { id: 102, label: 'From the Cellar', shelf_id: 1, weight: 2 },
  { id: 103, label: 'Pots', shelf_id: 3, weight: 1 },
  { id: 250, label: 'Lids', shelf_id: 3, weight: 2 },
];
/** All shelves are in its menu too. The data of a crate has only the number of its own. */
const cratePage = (
  id: string,
) => `<nav id="menu"></nav><main><h1 id="label"></h1><p id="shelf"></p></main>
  <script>
    const get = (path) => fetch('/keeping/api/' + path).then((answer) => answer.json());
    get('shelves').then(async (all) => {
      menu.innerHTML = all.map((one) => '<a href="/keeping/shelves/' + one.id + '">' + one.title + '</a>').join(' ');
      const crate = await get('crates/${id}');
      label.textContent = crate.label;
      shelf.textContent = all.find((one) => one.id === crate.shelf_id).title;
    });
  </script>`;

/** The page itself makes these words, so nothing that the site sends has them. And its menu has all of them too. */
const boxPage = (
  id: string,
) => `<nav id="menu"></nav><main><h1>Box ${id}</h1><p id="shelf"></p></main>
  <script>
    const all = ['poT', 'elddiM', 'ralleC'].map((one) => [...one].reverse().join(''));
    menu.innerHTML = all.map((one) => '<a href="/keeping/shelves/' + one + '">' + one + '</a>').join(' ');
    shelf.textContent = all[${id} % 3];
  </script>`;

export function answerKeeping({ url, request, response, page, json }: Asked) {
  const words = (url.searchParams.get('q') ?? '').toLowerCase();
  const found = teas.filter(({ name }) => name.toLowerCase().includes(words));
  const path = url.pathname.replace('/keeping', '');
  const [, api, crate = ''] = /^(\/api)?\/crates?\/(\d+)$/.exec(path) ?? [];
  if (crate && !api) return page('Crate', cratePage(crate));
  if (crate) return json(200, crates.find(({ id }) => String(id) === crate) ?? {});
  if (path === '/api/shelves') return json(200, shelves);
  const [, box] = /^\/box\/(\d+)$/.exec(path) ?? [];
  if (box) return page('Box', boxPage(box));
  switch (path) {
    case '/written':
      return page(
        'Teas',
        `${menu}<h2>Teas with "${words.replaceAll(/\W/g, '')}"</h2>
         <select><option>Cheapest first<option>Newest first</select>
         <ul>${found
           .map(
             ({ id, name, from, price, sold }, at) => `<li class="tea css-1x${at}9">
               <h3><a href="tea/${id}">${name.replace(' of ', ' <em>of</em> ')}</a></h3>
               <span class="tea-price">€ ${price.toFixed(2)}</span> <i>from</i>
               <span class="place mt-2">${from}</span>
               <span class="tag yf-87rm1i"></span><span class="tag yf-87rm1i">Tea no ${at + 1}</span>
               <time datetime="2026-0${at + 1}-02">${at + 1} months ago</time>
               <script>document.title = 'It ran'</script><b>${sold.toLocaleString('en')} sold</b></li>`,
           )
           .join('')}</ul>
         <p class="key">Our key is AKIA${'3EXAMPLE7QWERTYZ'}</p>${foot}`,
      );
    // A tool gave its parts their names, and other ones each week. The whole card is a link.
    case '/built': {
      const week = url.searchParams.get('week') ?? '1a';
      return page(
        'Teas',
        `<ul class="Teas_list__q${week}Zt">${found
          .map(
            ({ id, name, from, price }) => `<li class="css-${week}4qi9-Card e1vyq${week}80">
              <p class="_told_${week}3j4_12">It costs € ${price.toFixed(2)} for a small bag</p>
              <a href="tea/${id}"><span><p class="Card_heading__x${week}2z">
                <span class="visually-hidden">${name}, a tea from ${from}</span>
                <span aria-hidden="true">${name}</span></p></span></a>
              <b class="css-${week}9q2 e7bczt${week}40">Brewed at ${price * 2 + 60} degrees</b>
              <a href="from/${from.split(',')[0]}"><i>${from}</i></a></li>`,
          )
          .join('')}</ul>${foot}`,
      );
    }
    // Its heads say what is in the columns, and the styles are the same for a few of them.
    case '/table':
      return page(
        'Teas',
        `<table><thead><tr><th>Tea</th><th>From</th><th>Price each</th></tr></thead><tbody class="body">${found
          .map(({ id, name, from, price }) => {
            const all = from
              .split(', ')
              .map((one) => `<a class="loud" href="in/${one}">${one}</a>`);
            const place = all.length > 1 ? all.join(', ') : from;
            return `<tr class="line"><td class="cell"><span><a class="loud" href="tea/${id}">${name}</a></span></td>
              <td class="cell">${place}</td><td class="cell"><b>${price.toFixed(2)}</b></td></tr>`;
          })
          .join('')}</tbody></table>${foot}`,
      );
    // Each picture has a name that no other one has, and that makes it no fact.
    case '/cards': {
      const cards = [...Array(12).keys()].map((at) => ({
        ...{ kind: String.fromCharCode(97 + at).repeat(3), name: `Tea card number ${at + 1}` },
      }));
      return page(
        'Cards',
        cards
          .filter(({ name }) => name.toLowerCase().includes(words))
          .map(
            ({ kind, name }) => `<div class="card"><a class="face" href="card/${kind}"></a>
              <span class="label">${name}</span><img class="art ${kind}" alt="${name} (${kind})">
              by <a class="maker" href="by/${kind}">The house of cards and tea ${kind}</a></div>`,
          )
          .join(''),
      );
    }
    // The town that someone is from has a host of its own, and that sends them on to another one.
    case '/town': {
      const to = `http://www.${request.headers.host?.replace(/^\w+\./, '')}/keeping/written${url.search}`;
      if (!request.headers.host?.startsWith('uji.')) break;
      response.writeHead(301, { location: to });
      return void response.end();
    }
    // Its page has only code, and asks for the rest.
    case '/app':
      return page(
        'Teas',
        `<input id="note" aria-label="Note"><button id="say">Say it</button><ul id="list"></ul><p id="told"></p>
         <script>
           fetch('/keeping/api/menu').then((answer) => answer.json());
           fetch('/keeping/collect', { method: 'POST', body: '{"seen":"${words}"}' });
           fetch('/keeping/api/teas?n=20&q=${encodeURIComponent(words)}').then((answer) => answer.json())
             .then(({ teas }) => { list.innerHTML = teas.map((tea) =>
               '<li>' + tea.name + ' ' + tea.sold.toLocaleString('en') + ' sold</li>').join(''); });
           say.onclick = async () => {
             const body = JSON.stringify({ note: note.value, loud: false });
             const headers = { 'content-type': 'application/json' };
             const sent = { method: 'POST', headers, body };
             const how = {
               '/copy': (to) => new Request(to, sent).clone(),
               '/piece': (to) => new Request(to, { ...sent, body: new Blob([body]) }),
             }[location.hash.slice(1)];
             const to = '/keeping/api/say' + location.hash.slice(1);
             await (how ? fetch(how(to)) : fetch(to, sent));
             told.textContent = 'Said ' + note.value;
           };
         </script>`,
      );
    // One box that looks for all kinds of things, with a filter beside them.
    case '/kinds':
      return page(
        'Search',
        `<div id="all"></div>
         <script>
           const part = (title, all) => '<h2>' + title + '</h2><ul>' +
             all.map((one) => '<li>' + Object.values(one).join(' ') + '</li>').join('') + '</ul>';
           fetch('/keeping/api/kinds?q=${encodeURIComponent(words)}').then((answer) => answer.json())
             .then(({ kinds, teas, shops }) => { document.getElementById('all').innerHTML =
               part('Only', kinds) + part('Teas', teas) + part('Shops', shops); });
         </script>`,
      );
    case '/api/kinds': {
      const shops = ['Uji', 'Kaga', 'Shizuoka'].map((town) => ({ town, shop: `House of ${town}` }));
      return json(200, {
        teas: found.map(({ name, from }) => ({ name, from })),
        shops: shops.filter(({ shop }) => shop.toLowerCase().includes(words)),
        kinds: found.map(({ id }) => ({ kind: id.slice(0, 3) })),
      });
    }
    case '/api/teas':
      return json(200, { teas: found, took: 3, all: ['All our shops', 'About the tea house'] });
    case '/api/menu':
      return json(200, { all: ['All our shops', 'About the tea house'] });
    case '/collect':
    case '/api/say':
    case '/api/say/copy':
    case '/api/say/piece':
      return json(200, { ok: true });
    // It takes a while until it begins to ask.
    case '/slow':
      return page(
        'Teas',
        `<ul id="list"></ul><script>
           fetch('/keeping/wait').then(() => fetch('/keeping/api/teas?q=${encodeURIComponent(words)}'))
             .then((answer) => answer.json()).then(({ teas }) => {
               list.innerHTML = teas.map(({ name }) => '<li>' + name + '</li>').join(''); });
         </script>`,
      );
    case '/wait':
      return void setTimeout(() => json(200, { ok: true }), 5_000);
    case '/busy':
      response.writeHead(429, { 'content-type': 'text/html' });
      return void response.end('<p>Too many questions</p>');
  }
  if (path === '/onward') {
    response.writeHead(303, { location: url.searchParams.get('to') ?? '/' });
    return void response.end();
  }
  const say = teas.find(({ id }) => path === `/say/${id}` || path === `/api/say/${id}`);
  if (say && path.startsWith('/api')) return json(201, { to: `/keeping/leaf/${say.id}#said` });
  if (say) return page('Say something', sayPage(say.id));
  const sign = teas.find(({ id }) => path === `/sign/${id}`);
  if (sign) return signOf(sign, { request, response, page });
  const task = teas.find(({ id }) => path === `/task/${id}` || path === `/api/task/${id}`);
  if (task && path.startsWith('/api'))
    return json(200, { ...task, done: request.method !== 'GET' });
  if (task) return page(task.name, taskPage(task.id));
  const leaf = teas.find(({ id }) => path === `/leaf/${id}`);
  if (leaf) return page(leaf.name, leafPage(leaf));
  const jar = teas.find(({ id }) => path === `/jar/${id}`);
  const shelf = teas.find(({ id }) => path === `/shelf/${id}`);
  if (shelf) return page(shelf.name, shelfPage(shelf.id));
  if (jar) {
    const [color, stock] = jar.price < 9 ? ['green', 'Full'] : ['red', `Almost gone`];
    const signs = `<span class="ui label">Tea</span> <span class="ui ${color} label stock-sign">${stock}</span>`;
    return page(jar.name, `${menu}<h1>${jar.name}</h1><p>From ${jar.from}</p>${signs}${foot}`);
  }
  const bag = teas.find(({ id }) => path === `/bag/${id}`);
  const all = teas.find(({ id }) => path === `/bag/${id}.json`);
  if (all) return json(200, { bag: { from: all.from, sold: all.sold, id: all.id } });
  if (bag) {
    return page(
      bag.name,
      `<h1>${bag.name}</h1><p>It is from <b>${bag.from}</b>, and ${bag.sold.toLocaleString('en')} are sold.</p>
       <a href="${bag.id}.json">As data</a> <a href="all.json">All of them as data</a>
       ${teas.map(({ id, name }) => `<a href="${id}">${name}</a>`).join(' ')}`,
    );
  }
  const tea = teas.find(({ id }) => path === `/tea/${id}`);
  if (tea) {
    const others = teas.filter((one) => one !== tea);
    return page(
      tea.name,
      `${menu}<h1><span class="searchmatch">${tea.name.split(' ')[0]}</span> of ${tea.name.split(' ')[2]}</h1>
       <div><div><p>Sold <b>${tea.sold.toLocaleString('en')}</b> times</p><p>By <a href="/ada">Ada</a></p></div></div>
       <table>
         <tr><th>Comes from</th><td>${tea.from}</td></tr>
         <tr><th>Costs:</th><td>€ ${tea.price.toFixed(2)}</td></tr>
         <tr><th>Cup</th><td>A small one</td></tr></table>
       ${others.map(({ id, name }) => `<a href="${id}">${name}</a>`).join(' ')}${foot}`,
    );
  }
  response.writeHead(404, { 'content-type': 'text/html' });
  response.end(`${menu}<h1>Nothing here</h1>`);
}
