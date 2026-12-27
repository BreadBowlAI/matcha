import { makePage } from './page.ts';

/** What an agent asked: a yes, a secret, a hand on a tab, or to be let in. */
const body = `<main id="yes" hidden>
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

<main id="unlock" hidden>
  <p class="soft who"></p>
  <h1 class="about"></h1>
  <p id="unlock-say"></p>
  <form id="unlock-form">
    <fieldset><legend>What it may use</legend><div id="unlock-list"></div></fieldset>
    <p class="soft">The agent uses them without seeing them. They lock again by themselves when it is done, or after 30 quiet minutes.</p>
    <p class="stop" role="alert"></p>
    <div class="row"><button class="main">Unlock</button><button type="button" data-finish="no">No</button></div>
  </form>
</main>

<main id="help" class="wide" hidden>
  <div class="top">
    <div><p class="soft who"></p><h1 class="about"></h1></div>
    <div class="row"><button class="main" data-finish="done">Done</button><button data-finish="no">I can't</button></div>
  </div>
  <div id="to-window" class="note" hidden>
    <p>Does the site say that you are a robot, or not let you sign in? Then do it in an ordinary window. Nothing but you uses that one.</p>
    <button id="open-window">Open a window</button>
  </div>
  <div id="in-window" class="note" hidden>
    <h2>It is in a window of its own now</h2>
    <p>You find it on this computer, next to your other windows. Only you use it, and the agent waits. Do it there, then come back here and press <strong>Done</strong>.</p>
  </div>
  <div id="live">
    <div id="tabs" role="group" aria-label="Tabs"></div>
    <div id="address"></div>
    <img id="screen" tabindex="0" alt="The page, live. Click it, then type.">
    <form id="type-form" class="row">
      <input id="type-field" aria-label="Text to type" placeholder="Click a field first" autocomplete="off">
      <button>Type it</button>
      <button type="button" data-key="Enter">Enter</button><button type="button" data-key="Backspace">Erase</button>
      <button type="button" data-key="PageUp">Scroll up</button><button type="button" data-key="PageDown">Scroll down</button>
    </form>
  </div>
  <label for="help-note">Tell the agent something. You can leave this empty.</label>
  <input id="help-note" autocomplete="off">
  <p class="stop" role="alert"></p>
</main>

<main id="end" hidden><h1 id="end-title"></h1><p>You can close this page.</p></main>
`;

const script = `
const TITLE = 'An agent needs you';
let tab, size = [1280, 800], over = false;
function end(text) { over = true; $('end-title').textContent = text; show('end'); }

const broken = (error) => end(error.message);
async function opened() {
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
    $('secret-say').textContent = 'It will be saved as "' + name + '", and only works on ' + sites.join(', ') + '.' +
      (now.instead_of ? ' Careful: you have a "' + name + '" already, for ' + now.instead_of.join(', ') + '. This takes its place.' : '');
    $(kind === 'login' && !username ? 'secret-user' : 'secret-value').focus();
  }
  if (now.kind === 'unlock') offer(now);
  if (now.kind === 'help') { tabs(now); watch(); }
}

async function reveal({ name, kind, sites }) {
  const { username, value, code, passkeys } = await data('show');
  $('show-say').textContent = 'Saved as "' + name + '", for ' + sites.join(', ') + '. Only you see this.' +
    (passkeys ? ' It also has a passkey, which stays in Matcha.' : '');
  const rows = [['User name', username], [kind === 'login' ? 'Password' : 'Key', value], ['Code right now', code]];
  $('show-list').replaceChildren(...rows.filter(([, text]) => text).flatMap(([label, text], at) => {
    const field = made('input', undefined, { id: 'show-' + at, readOnly: true, value: text });
    const row = made('div', undefined, { className: 'row tight' });
    row.append(field, copyButton(() => text, label.toLowerCase()));
    return [made('label', label, { htmlFor: field.id }), row];
  }));
}
function offer({ env, items }) {
  $('unlock-say').textContent = items.length > 0
    ? 'These are your only-me secrets. Pick what "' + env + '" may use this time.'
    : 'You have no only-me secrets yet. Unlock it anyway, and the agent can ask you for one.';
  $('unlock-list').parentElement.hidden = items.length === 0;
  $('unlock-list').replaceChildren(...items.map(({ id, name, username, sites, environments }) => {
    const line = made('label', undefined, { className: 'pick' });
    const box = made('input', undefined, { type: 'checkbox', value: id, checked: environments.includes(env) });
    line.append(box, made('span', [name, username, sites.join(', ')].filter(Boolean).join('  ·  ')));
    return line;
  }));
}
let sure = false;
$('show-delete').onclick = async () => {
  if (!sure) { sure = true; $('show-delete').textContent = 'Really delete it? Nobody can undo that'; return; }
  try { await call('delete'); end('Deleted. The agent can carry on.'); } catch (error) { say(error.message); }
};

// The window opens where Matcha runs, and that is no use to someone on their phone.
const isHere = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
let away = false;
function tabs(now) {
  away = now.window === 'open';
  $('in-window').hidden = !away;
  $('live').hidden = away;
  $('to-window').hidden = away || !(isHere && now.window === 'can');
  if (away) return;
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

$('open-window').onclick = async () => {
  $('open-window').disabled = true;
  say('');
  // Pictures would come from a browser that is not there any more.
  away = true;
  try { await sending; await call('window'); } catch (error) { say(error.message); }
  await data('see').then(tabs, () => {});
  $('open-window').disabled = false;
};

async function watch() {
  let turn = 0;
  while (!over && shown === 'help') {
    if (away) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!over && !$('open-window').disabled) await data('see').then(tabs, () => {});
      continue;
    }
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
      if (error.code === 'LOCKED') return;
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

sent($('secret-form'), async () => {
  await call('secret', { value: $('secret-value').value || undefined, username: $('secret-user').value || undefined, code: $('secret-seed').value || undefined });
  end('Saved. The agent can carry on.');
});
sent($('unlock-form'), async () => {
  const ids = [...document.querySelectorAll('#unlock-list input:checked')].map((box) => box.value);
  await call('unlock', { ids });
  end('Unlocked. The agent can carry on.');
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
`;

export const askPage = makePage('Matcha needs you', body, script);
