/** Pages for reading and changing blanks. The site remembers what was changed. */
export interface Desk {
  tickets: Map<string, Ticket>;
  /** After this, the same things look different and are somewhere else. */
  isRedesigned: boolean;
}

interface Ticket {
  title: string;
  by: string;
  state: 'Open' | 'Closed';
  priority: 'Low' | 'High';
  watched: boolean;
  team: string;
}

export interface Asked {
  url: URL;
  method: string;
  signedIn: boolean;
  /** What was sent along, like a form. */
  sent: () => Promise<string>;
}

/** A page to send, somewhere else to go, or data. */
export type Answer =
  { title: string; body: string } | { to: string } | { status: number; json: object };

export const newDesk = (): Desk => ({
  isRedesigned: false,
  tickets: new Map(
    (
      [
        ['Door squeaks', 'Ada Low'],
        ['Lamp is broken', 'Bo Chen'],
        ['No hot water', 'Cy Diaz'],
        ['Key got lost', 'Di Evans'],
      ] as const
    ).map(([title, by], index) => [
      String(index + 1),
      { title, by, state: 'Open', priority: 'Low', watched: false, team: 'Day' },
    ]),
  ),
});

const goods = ['Mug', 'Tea pot', 'Tea tin', 'Kettle', 'Tea spoon', 'Tray', 'Tea light'].map(
  (name, index) => ({ id: index + 1, name, price: 4 + index * 3 }),
);
const money = (price: number) => `$${price}.00`;

export async function answerDesk(asked: Asked, desk: Desk): Promise<Answer | undefined> {
  const { url, method, signedIn } = asked;
  const [, area = '', id = '', what] = url.pathname.split('/');
  const ticket = desk.tickets.get(id);
  const isApi = area === 'api';

  // The site sends these finished.
  if (area === 'tickets' && ticket) {
    if (method === 'POST') {
      const form = new URLSearchParams(await asked.sent());
      if (what === 'state') ticket.state = ticket.state === 'Open' ? 'Closed' : 'Open';
      if (what === 'title') ticket.title = form.get('title') ?? '';
      if (what === 'priority') ticket.priority = form.get('priority') === 'High' ? 'High' : 'Low';
      if (what === 'team') ticket.team = form.get('team') ?? '';
      if (what === 'watch') ticket.watched = !ticket.watched;
      return { to: `/tickets/${id}` };
    }
    return { title: 'Ticket', body: desk.isRedesigned ? newLook(id, ticket) : look(id, ticket) };
  }
  // Its old address.
  if (area === 'problems') return { to: `/tickets/${id}` };
  if (area === 'orders') {
    if (!signedIn) return { to: '/login' };
    return { title: `Order ${id}`, body: `<p>Total: <b class="total">$${id}4.50</b></p>` };
  }

  // This one sends an empty page, and then loads its data.
  if (area === 'goods' && id) return { title: 'Shop', body: shop(id) };
  const good = goods.find((one) => isApi && id === 'goods' && String(one.id) === what);
  if (good) {
    const { name, price } = good;
    const others = goods.filter((one) => one !== good).slice(0, 2);
    return { status: 200, json: { good: { name, cost: money(price) }, others } };
  }

  // Its script picks what you picked last time. The site itself knows nothing of that.
  if (area === 'settings') {
    return {
      title: 'Settings',
      body: `<label>Theme <select onchange="localStorage.theme = value">
        <option>Auto</option><option>Light</option><option>Dark</option></select></label>
        <script>document.querySelector('select').value = localStorage.theme ?? 'Auto'</script>`,
    };
  }

  if (area === 'catalog') {
    const words = url.searchParams.get('q') ?? '';
    const at = Number(url.searchParams.get('page') ?? 1);
    const found = goods.filter(({ name }) => name.toLowerCase().includes(words));
    const shown = found.slice(at * 2 - 2, at * 2);
    const more = `/catalog?q=${words}&page=${at + 1}`;
    const rows = shown.map(
      ({ id: number, name, price }) =>
        `<li class="good"><a href="/goods/${number}">${name}</a> <span class="cost">${money(price)}</span></li>`,
    );
    return {
      title: 'Catalog',
      body: `<ul class="popular"><li><a href="/goods/6">Tray</a></li><li><a href="/goods/4">Kettle</a></li></ul>
        ${shown.length > 0 ? `<ul class="goods">${rows.join('')}</ul>` : '<p>Nothing found</p>'}
        ${found.length > at * 2 ? `<a rel="next" href="${more}">Next</a>` : ''}`,
    };
  }
  return undefined;
}

const forms = (id: string, { title, state, priority, watched, team }: Ticket) => `
  <form method="post" action="/tickets/${id}/state">
    <button>${state === 'Open' ? 'Close' : 'Reopen'} ticket</button></form>
  <form method="post" action="/tickets/${id}/title">
    <input name="title" aria-label="New title" value="${title}"><button>Save</button></form>
  <form method="post" action="/tickets/${id}/priority">
    <select name="priority" aria-label="Priority" onchange="form.submit()">
      ${['Low', 'High'].map((one) => `<option${one === priority ? ' selected' : ''}>${one}</option>`).join('')}
    </select></form>
  <form method="post" action="/tickets/${id}/team"><fieldset><legend>Team</legend>
    ${['Day', 'Night', 'Weekend'].map((one) => `<span><input type="radio" name="team" id="${one}" value="${one}"${one === team ? ' checked' : ''} onchange="form.submit()"><label for="${one}"><span>${one}</span></label></span>`).join('')}
  </fieldset></form>
  <label><input type="checkbox" ${watched ? 'checked' : ''}
    onchange="fetch('/tickets/${id}/watch', { method: 'POST' })"> Watch this</label>
  <button onclick="document.querySelector('[data-state]').textContent = 'Closed'">Only pretend</button>`;

/** The last ticket has everything twice: at the top, and at the bottom. */
const look = (id: string, ticket: Ticket) => `
  <div class="ticket"><h2 class="ticket-title">${ticket.title}</h2>
    <span class="badge" data-state>${ticket.state}</span>
    <p class="meta">Reported by <a class="person" href="/people/${id}">${ticket.by}</a> today</p>
    ${forms(id, ticket).repeat(id === '4' ? 2 : 1)}</div>`;

const newLook = (id: string, ticket: Ticket) => `
  <main><nav>Home / Tickets / ${id}</nav><dl class="facts">
    <dt>What</dt><dd>${ticket.title}</dd><dt>Who</dt><dd>${ticket.by}</dd>
    <dt>How is it</dt><dd data-state>${ticket.state}</dd></dl>${forms(id, ticket)}</main>`;

const shop = (id: string) => `
  <div id="good">Loading</div><script>
    setTimeout(async () => {
      const { good: { name, cost }, others } = await (await fetch('/api/goods/${id}')).json();
      good.innerHTML = '<h2 class="name">' + name + '</h2><p>Now only <b class="cost">' + cost + '</b></p><ul>'
        + others.map((one) => '<li>' + one.name + '</li>').join('') + '</ul>';
    }, 150);
  </script>`;
