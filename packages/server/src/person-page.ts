/**
 * The page a person sees. One file, no build step, nothing loaded from anywhere else.
 * Everything from an agent or a website is put in as text, never as HTML.
 */

export const style = `
:root {
  color-scheme: light dark;
  --ink: light-dark(#1d2a1f, #e8efe6);
  --soft: light-dark(#5a6b5c, #a3b3a4);
  --paper: light-dark(#f6f8f3, #141a15);
  --card: light-dark(#ffffff, #1d251e);
  --line: light-dark(#d5ddd0, #344036);
  --leaf: light-dark(#3f6f3a, #8fc487);
  --on-leaf: light-dark(#ffffff, #11200f);
  --stop: light-dark(#a33a2a, #f0a090);
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body {
  margin: 0; min-height: 100vh; background: var(--paper); color: var(--ink);
  font: 18px/1.5 system-ui, sans-serif;
}
main { max-width: 34rem; margin: 0 auto; padding: 2.5rem 1.25rem; }
main.wide { max-width: 82rem; padding-top: 1.25rem; }
h1 { font-size: 1.5rem; line-height: 1.3; margin: 0 0 .5rem; text-wrap: balance; overflow-wrap: anywhere; }
p { margin: 0 0 1rem; }
.soft { color: var(--soft); font-size: 1rem; }
input + .soft, #secret-promise { margin-top: .6rem; }
.stop { color: var(--stop); min-height: 1.5em; }
label { display: block; font-weight: 600; margin: 1rem 0 .35rem; }
input, textarea {
  width: 100%; font: inherit; color: inherit; background: var(--card);
  border: 1.5px solid var(--line); border-radius: 8px; padding: .6rem .75rem;
}
button {
  font: inherit; font-weight: 600; border-radius: 8px; padding: .55rem 1.1rem; cursor: pointer;
  border: 1.5px solid var(--line); background: var(--card); color: var(--ink); white-space: nowrap;
}
button.main { background: var(--leaf); border-color: var(--leaf); color: var(--on-leaf); }
button:disabled { opacity: .5; cursor: default; }
:focus-visible { outline: 3px solid var(--leaf); outline-offset: 2px; }
.row { display: flex; flex-wrap: wrap; gap: .6rem; margin-top: 1rem; align-items: center; }
.row input { flex: 1 1 14rem; width: auto; min-width: 0; }
.row.tight { margin-top: 0; }
.top { display: flex; flex-wrap: wrap; gap: .75rem 2rem; align-items: end; justify-content: space-between; margin-bottom: 1rem; }
.top > div:first-child { flex: 1 1 20rem; min-width: 0; }
.top .row { margin: 0; }
#tabs { display: flex; gap: .4rem; overflow-x: auto; padding: 3px 3px .6rem; }
#tabs button { font-size: .95rem; font-weight: 400; padding: .3rem .7rem; max-width: 16rem; overflow: hidden; text-overflow: ellipsis; }
#tabs button[aria-pressed=true] { border-color: var(--leaf); font-weight: 600; }
#address { font: .9rem ui-monospace, monospace; color: var(--soft); overflow-wrap: anywhere; margin-bottom: .4rem; }
#screen { display: block; width: 100%; height: auto; border: 1.5px solid var(--line); border-radius: 8px; background: #fff; cursor: default; touch-action: manipulation; min-height: 8rem; }
`;

const body = `
<main id="code">
  <h1>An agent needs you</h1>
  <p id="code-say"></p>
  <form id="code-form">
    <label for="code-field">Your code</label>
    <input id="code-field" type="password" autocomplete="off" required minlength="6">
    <p class="stop" role="alert"></p>
    <button class="main">Open</button>
  </form>
</main>

<main id="yes" hidden>
  <p class="soft who"></p>
  <h1 class="about"></h1>
  <p id="yes-say"></p>
  <label for="yes-note">Anything to add? You can leave this empty.</label>
  <textarea id="yes-note" rows="2"></textarea>
  <p class="stop" role="alert"></p>
  <div class="row"><button class="main" data-finish="done">Yes</button><button data-finish="no">No</button></div>
</main>

<main id="secret" hidden>
  <p class="soft who"></p>
  <h1 class="about"></h1>
  <p id="secret-say"></p>
  <form id="secret-form">
    <label for="secret-user">User name or email</label>
    <input id="secret-user" autocomplete="off">
    <label for="secret-value" id="secret-name"></label>
    <input id="secret-value" type="password" autocomplete="off" aria-describedby="secret-promise">
    <div id="secret-code">
      <label for="secret-seed">Setup key for one-time codes</label>
      <input id="secret-seed" type="password" autocomplete="off" aria-describedby="secret-seed-say">
      <p class="soft" id="secret-seed-say">Only if this login asks for a code from an app. The site shows this key when you add an app, under "can't scan the QR code?".</p>
    </div>
    <p class="soft" id="secret-promise">The agent can use this, but never see it.</p>
    <p class="stop" role="alert"></p>
    <div class="row"><button class="main">Save</button><button type="button" data-finish="no">No</button></div>
  </form>
</main>

<main id="show" hidden>
  <p class="soft who"></p>
  <h1 class="about"></h1>
  <p id="show-say"></p>
  <div id="show-list"></div>
  <p class="stop" role="alert"></p>
  <div class="row"><button class="main" data-finish="done">Done</button><button id="show-delete">Delete it</button></div>
</main>

<main id="help" class="wide" hidden>
  <div class="top">
    <div><p class="soft who"></p><h1 class="about"></h1></div>
    <div class="row"><button class="main" data-finish="done">Done</button><button data-finish="no">I can't</button></div>
  </div>
  <div id="tabs" role="group" aria-label="Tabs"></div>
  <div id="address"></div>
  <img id="screen" tabindex="0" alt="The page, live. Click it, then type.">
  <form id="type-form" class="row">
    <input id="type-field" aria-label="Text to type" placeholder="Click a field first" autocomplete="off">
    <button>Type it</button>
    <button type="button" data-key="Enter">Enter</button><button type="button" data-key="Backspace">Erase</button>
    <button type="button" data-key="PageUp">Scroll up</button><button type="button" data-key="PageDown">Scroll down</button>
  </form>
  <label for="help-note">Tell the agent something. You can leave this empty.</label>
  <input id="help-note" autocomplete="off">
  <p class="stop" role="alert"></p>
</main>

<main id="end" hidden><h1 id="end-title"></h1><p>You can close this page.</p></main>
`;

export const script = `
const $ = (id) => document.getElementById(id);
const base = location.pathname;
let pass = sessionStorage.getItem(base) ?? '';
let shown = 'code', tab, size = [1280, 800], over = false;

async function call(name, body = {}) {
  const answer = await fetch(base + '/' + name, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + pass },
    body: JSON.stringify(body),
  });
  if (answer.ok) return answer;
  const { error } = await answer.json().catch(() => ({ error: { message: 'Matcha did not answer.' } }));
  throw Object.assign(new Error(error.message), error);
}
const data = async (name, body) => (await call(name, body)).json();

function show(id) {
  for (const part of document.querySelectorAll('main')) part.hidden = part.id !== id;
  shown = id;
}
const say = (text) => { for (const line of document.querySelectorAll('.stop')) line.textContent = text; };
function end(text) { over = true; sessionStorage.removeItem(base); $('end-title').textContent = text; show('end'); }

async function start() {
  try {
    if (pass) return await open();
  } catch { pass = ''; }
  try {
    const { known } = await data('hello');
    $('code-say').textContent = known
      ? 'Type the code you picked before.'
      : 'First time here. Pick a code that only you know. You will use it each time. Do not tell the agent.';
    $('code-field').focus();
  } catch (error) { end(error.message); }
}

async function open() {
  const now = await data('see');
  for (const line of document.querySelectorAll('.about')) line.textContent = now.about;
  for (const line of document.querySelectorAll('.who')) line.textContent = (now.agent === 'agent' ? 'Your agent' : now.agent) + ' asks' + (now.env === 'main' ? '' : ', in ' + now.env);
  show(now.kind);
  if (now.kind === 'yes' && now.secret) {
    $('yes-say').textContent = 'If you say yes, "' + now.secret.name + '" may also be used on ' + now.secret.sites.join(', ') + '.';
  }
  if (now.kind === 'show') await reveal(now.secret);
  if (now.kind === 'secret') {
    const { name, kind, sites, username } = now.secret;
    $('secret-name').textContent = kind === 'login' ? 'Password' : 'Key';
    for (const part of [$('secret-code'), $('secret-user'), $('secret-user').labels[0]]) part.hidden = kind !== 'login';
    $('secret-user').value = username ?? '';
    $('secret-say').textContent = 'It will be saved as "' + name + '", and only works on ' + sites.join(', ') + '.';
    $(kind === 'login' && !username ? 'secret-user' : 'secret-value').focus();
  }
  if (now.kind === 'help') { tabs(now); watch(); }
}

async function reveal({ name, kind, sites }) {
  const { username, value, code, passkeys } = await data('show');
  $('show-say').textContent = 'Saved as "' + name + '", for ' + sites.join(', ') + '. Only you see this.' +
    (passkeys ? ' It also has a passkey, which stays in Matcha.' : '');
  const rows = [['User name', username], [kind === 'login' ? 'Password' : 'Key', value], ['Code right now', code]];
  $('show-list').replaceChildren(...rows.filter(([, text]) => text).flatMap(([label, text], at) => {
    const title = document.createElement('label'), row = document.createElement('div'), field = document.createElement('input'), copy = document.createElement('button');
    title.textContent = label;
    title.htmlFor = field.id = 'show-' + at;
    field.readOnly = true;
    field.value = text;
    copy.textContent = 'Copy';
    copy.setAttribute('aria-label', 'Copy ' + label.toLowerCase());
    copy.onclick = async () => { field.select(); copy.textContent = await navigator.clipboard?.writeText(text).then(() => 'Copied', () => null) ?? 'Selected'; };
    row.className = 'row tight';
    row.append(field, copy);
    return [title, row];
  }));
}
let sure = false;
$('show-delete').onclick = async () => {
  if (!sure) { sure = true; $('show-delete').textContent = 'Really delete it? Nobody can undo that'; return; }
  try { await call('delete'); end('Deleted. The agent can carry on.'); } catch (error) { say(error.message); }
};

function tabs(now) {
  tab = now.tab;
  const buttons = now.tabs.map((item) => {
    const button = document.createElement('button');
    button.textContent = item.title || item.url || item.tab;
    button.setAttribute('aria-pressed', String(item.tab === tab));
    button.onclick = () => { tab = item.tab; for (const other of buttons) other.setAttribute('aria-pressed', String(other === button)); };
    return button;
  });
  $('tabs').replaceChildren(...buttons);
  $('tabs').hidden = buttons.length < 2;
  $('address').textContent = now.tabs.find((item) => item.tab === tab)?.url ?? '';
}

async function watch() {
  let turn = 0;
  while (!over && shown === 'help') {
    try {
      if (turn++ % 5 === 4) tabs(await data('see'));
      const answer = await call('picture', { tab });
      size = answer.headers.get('x-size').split(' ').map(Number);
      const old = $('screen').src;
      $('screen').src = URL.createObjectURL(await answer.blob());
      await $('screen').decode().catch(() => {});
      if (old) URL.revokeObjectURL(old);
      say('');
    } catch (error) {
      if (over) return;
      if (error.code === 'NOT_ALLOWED') return location.reload();
      say(error.message);
      if (/finished|link/.test(error.message)) return end(error.message);
      await data('see').then(tabs, () => {});
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    await new Promise((resolve) => setTimeout(resolve, document.hidden ? 2000 : 120));
  }
}

// One at a time and in order, or fast typing would arrive mixed up.
let sending = Promise.resolve();
function hand(input) {
  const at = tab;
  sending = sending.then(() => call('hand', { tab: at, input })).catch((error) => say(error.message));
  return sending;
}
const place = (event) => {
  const box = $('screen').getBoundingClientRect();
  return { x: (event.clientX - box.left) * size[0] / box.width, y: (event.clientY - box.top) * size[1] / box.height };
};
$('screen').onclick = (event) => { $('screen').focus({ preventScroll: true }); hand({ do: 'click', ...place(event) }); };
let rolled = 0, rolling;
$('screen').addEventListener('wheel', (event) => {
  event.preventDefault();
  rolled += event.deltaY;
  const at = place(event);
  rolling ??= setTimeout(() => { hand({ do: 'scroll', ...at, by: Math.max(-5000, Math.min(5000, rolled)) }); rolled = 0; rolling = undefined; }, 80);
}, { passive: false });
const keys = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
$('screen').onkeydown = (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (event.key.length === 1) hand({ do: 'text', text: event.key });
  else if (keys.includes(event.key)) hand({ do: 'key', key: event.key });
  else return;
  event.preventDefault();
};
document.addEventListener('paste', (event) => {
  if (document.activeElement === $('screen')) { event.preventDefault(); hand({ do: 'text', text: event.clipboardData.getData('text') }); }
});
$('type-form').onsubmit = (event) => {
  event.preventDefault();
  const text = $('type-field').value;
  if (text) hand({ do: 'text', text });
  $('type-field').value = '';
};
for (const button of document.querySelectorAll('[data-key]')) {
  button.onclick = () => hand({ do: 'key', key: button.dataset.key });
}

function sent(form, work) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button.main');
    button.disabled = true;
    say('');
    try { await work(); } catch (error) { say(error.message); }
    button.disabled = false;
  });
}
sent($('code-form'), async () => {
  ({ pass } = await data('enter', { code: $('code-field').value }));
  sessionStorage.setItem(base, pass);
  await open();
});
sent($('secret-form'), async () => {
  await call('secret', { value: $('secret-value').value || undefined, username: $('secret-user').value || undefined, code: $('secret-seed').value || undefined });
  end('Saved. The agent can carry on.');
});
for (const button of document.querySelectorAll('[data-finish]')) {
  button.onclick = async () => {
    const note = (shown === 'help' ? $('help-note') : $('yes-note')).value || undefined;
    try {
      await sending;
      await call('finish', { state: button.dataset.finish, note });
      end('Thanks. The agent can carry on.');
    } catch (error) { say(error.message); }
  };
}
start();
`;

export const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Matcha needs you</title>
<style>${style}</style>
${body}
<script>${script}</script>
</html>`;
