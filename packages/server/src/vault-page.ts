import { makePage } from './page.ts';

/** The vault, for the person it belongs to: a password manager. */
const body = `
<main id="vault" hidden>
  <div class="top">
    <div><h1>Your vault</h1></div>
    <div class="row"><button class="main" id="vault-add">Add</button><button id="vault-lock">Lock</button></div>
  </div>
  <p class="note" id="vault-open">An agent may use some of your only-me secrets right now. They lock by themselves after 30 quiet minutes, or when you press Lock.</p>
  <label for="find">Search</label>
  <input id="find" type="search" autocomplete="off">
  <div class="pills" id="tags" role="group" aria-label="Tags"></div>
  <ul id="list"></ul>
  <p class="soft" id="vault-none"></p>
  <p class="stop" role="alert"></p>
  <div class="row"><button id="vault-import">Import</button><button id="vault-export">Export</button><button id="vault-settings">Password and recovery</button></div>
</main>

<main id="item" hidden>
  <h1 id="item-title"></h1>
  <form id="item-form">
    <fieldset id="item-kind"><legend>What is it?</legend>
      <label class="pick"><input type="radio" name="kind" value="login"><span>A login, for signing in</span></label>
      <label class="pick"><input type="radio" name="kind" value="api_key"><span>A key, for programs and APIs</span></label>
    </fieldset>
    <label for="item-name">Name</label>
    <input id="item-name" autocomplete="off" autocapitalize="none" spellcheck="false" required maxlength="50">
    <label for="item-sites">Website</label>
    <input id="item-sites" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="github.com" aria-describedby="item-sites-say">
    <p class="soft" id="item-sites-say">It only ever goes to this site. More than one? Put a space between them.</p>
    <div id="item-user-part">
      <label for="item-user">User name or email</label>
      <div class="row tight"><input id="item-user" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
    </div>
    <label for="item-value" id="item-value-name"></label>
    <input id="item-value" type="password" autocomplete="off">
    <p class="soft" id="item-long">Six letters at least.</p>
    <div id="item-code-part">
      <div id="item-code-now"><label for="item-code">Code right now</label><div class="row tight"><input id="item-code" readonly></div>
        <label class="pick"><input type="checkbox" id="item-no-code"><span>Stop making codes for this login</span></label></div>
      <div id="item-seed-part"><label for="item-seed">Setup key for one-time codes</label>
        <input id="item-seed" type="password" autocomplete="off" aria-describedby="item-seed-say">
        <p class="soft" id="item-seed-say">Only if this login asks for a code from an app. The site shows this key when you add an app, under "can't scan the QR code?".</p></div>
    </div>
    <p class="soft" id="item-passkeys"></p>
    <fieldset><legend>Tags</legend>
      <div class="picks" id="item-tags"></div>
      <input id="item-new-tags" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="New tags" aria-describedby="item-tags-say">
      <p class="soft" id="item-tags-say">For sorting, like by project. One login can have many. Type new ones here, with a comma between them.</p>
    </fieldset>
    <label for="item-note">Note. Only you see it</label>
    <textarea id="item-note" rows="2"></textarea>
    <fieldset><legend>When may agents use it?</legend>
      <label class="pick"><input type="radio" name="who" value="agents"><span>Any time, without asking</span></label>
      <label class="pick"><input type="radio" name="who" value="only-me"><span><strong>Only me.</strong> They have to ask, and I unlock it</span></label>
    </fieldset>
    <fieldset id="item-envs"><legend>Where may they use it?</legend><div id="item-env-list"></div></fieldset>
    <details id="item-past"><summary>What it was before</summary><div id="item-past-list"></div></details>
    <p class="stop" role="alert"></p>
    <div class="row"><button class="main">Save</button><button type="button" data-back>Back</button><button type="button" id="item-delete">Delete it</button></div>
  </form>
</main>

<main id="import" hidden>
  <h1>Import logins</h1>
  <p>In your other password manager, or your browser, export your passwords as a <strong>CSV</strong> file. Then pick that file here.</p>
  <form id="import-form">
    <label for="import-file">The file</label>
    <input id="import-file" type="file" accept=".csv,text/csv" required>
    <fieldset><legend>When may agents use them?</legend>
      <label class="pick"><input type="radio" name="import-who" value="only-me" checked><span><strong>Only me.</strong> They have to ask, and I unlock it</span></label>
      <label class="pick"><input type="radio" name="import-who" value="agents"><span>Any time, without asking</span></label>
    </fieldset>
    <p class="soft">You can change this for each login later.</p>
    <p class="stop" role="alert"></p>
    <div class="row"><button class="main">Import</button><button type="button" data-back>Back</button></div>
  </form>
</main>

<main id="export" hidden>
  <h1>Export logins</h1>
  <p>This saves your logins as a <strong>CSV</strong> file. Browsers and other password managers can import that.</p>
  <p class="note"><strong>Nothing in that file is locked.</strong> Whoever opens it can read the passwords in it, and so can an agent on this computer. Import it in the other place, and then delete it.</p>
  <form id="export-form">
    <fieldset id="export-what"><legend>What goes in the file?</legend>
      <label class="pick"><input type="radio" name="export" value="all"><span>Everything</span></label>
      <label class="pick"><input type="radio" name="export" value="tags"><span>Only what has one of these tags</span></label>
      <div class="picks" id="export-tags"></div>
    </fieldset>
    <p class="soft" id="export-names"></p>
    <label for="export-password">Your password again</label>
    <input id="export-password" type="password" autocomplete="off" required>
    <p class="stop" role="alert"></p>
    <div class="row"><button class="main">Save the file</button><button type="button" data-back>Back</button></div>
  </form>
</main>

<main id="moved" hidden>
  <h1 id="moved-title"></h1>
  <p class="note" id="moved-note"></p>
  <div id="moved-left"><p>These did not come along, or only in part:</p><ul id="moved-list"></ul></div>
  <div class="row"><button class="main" data-back>Done</button></div>
</main>

<main id="settings" hidden>
  <h1>Password and recovery</h1>
  <form id="password-form">
    <label for="password-old">Your password now</label>
    <input id="password-old" type="password" autocomplete="off" required>
    <label for="password-new">Your new password</label>
    <input id="password-new" type="password" autocomplete="off" required>
    <p class="soft">Your recovery code stays the same.</p>
    <div class="row"><button class="main">Change it</button></div>
  </form>
  <form id="renew-form">
    <h2>A new recovery code</h2>
    <p>For when you lost the paper, or someone else may have seen it. Also after you changed a password that someone else knew. Everything gets new keys, and the old code stops working.</p>
    <label for="renew-password">Your password</label>
    <input id="renew-password" type="password" autocomplete="off" required>
    <div class="row"><button class="main">Make a new code</button></div>
  </form>
  <p class="stop" role="alert"></p>
  <div class="row"><button type="button" data-back>Back</button></div>
</main>

<main id="end" hidden><h1 id="end-title"></h1></main>
`;

const script = `
const TITLE = 'Your vault';
/** Someone who walked away should not leave their vault open. */
const AWAY_MS = 15 * 60 * 1000;
let all = [], environments = [], item;
/** The tag to show, or this for what has none. */
const NONE = '-';
let only = '';

const broken = (error) => { $('end-title').textContent = error.message; show('end'); };
let away;
function here() { clearTimeout(away); away = setTimeout(() => { if (pass) { forget(); location.reload(); } }, AWAY_MS); }
for (const sign of ['pointerdown', 'keydown']) document.addEventListener(sign, here);

async function opened() {
  here();
  const now = await data('items');
  ({ items: all, environments } = now);
  all.sort((a, b) => a.name.localeCompare(b.name));
  $('vault-open').hidden = !now.open;
  showTags();
  list();
  show('vault');
}

const allTags = () => [...new Set(all.flatMap(({ tags = [] }) => tags))].sort();
function showTags() {
  const tags = allTags();
  if (!tags.includes(only) && !(only === NONE && tags.length > 0)) only = '';
  const choices = [['', 'All'], ...tags.map((tag) => [tag, tag])];
  if (all.some(({ tags }) => !tags)) choices.push([NONE, 'No tag']);
  $('tags').hidden = tags.length === 0;
  $('tags').replaceChildren(...choices.map(([value, text]) => {
    const button = made('button', text, { type: 'button', ariaPressed: String(value === only) });
    button.onclick = () => {
      only = value;
      for (const one of $('tags').children) one.ariaPressed = String(one === button);
      list();
    };
    return button;
  }));
}
/** A box to tick for each tag there is. */
const tagBoxes = (name, ticked) => allTags().map((tag) => {
  const line = made('label', undefined, { className: 'pick' });
  line.append(made('input', undefined, { type: 'checkbox', name, value: tag, checked: ticked.includes(tag) }), made('span', tag));
  return line;
});
const ticked = (name) => [...document.getElementsByName(name)].filter((box) => box.checked).map((box) => box.value);
const picksOnly = () => (only && only !== NONE ? [only] : []);

function list() {
  const words = $('find').value.toLowerCase().split(/\\s+/).filter(Boolean);
  const found = all.filter(({ name, username = '', sites, tags = [] }) => {
    if (only === NONE ? tags.length > 0 : only && !tags.includes(only)) return false;
    const text = [name, username, ...sites, ...tags].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
  $('list').replaceChildren(...found.map(({ id, name, username, sites, only_me, tags = [] }) => {
    const button = made('button', undefined, { type: 'button' });
    const what = made('span', name);
    what.append(made('span', [username, sites.join(', ')].filter(Boolean).join('  ·  '), { className: 'soft' }));
    if (tags.length > 0) what.append(made('span', tags.map((tag) => '#' + tag).join('  '), { className: 'soft' }));
    button.append(what);
    if (only_me) button.append(made('span', 'Only me', { className: 'badge' }));
    button.onclick = () => look(id).catch((error) => say(error.message));
    const line = document.createElement('li');
    line.append(button);
    return line;
  }));
  $('list').hidden = found.length === 0;
  $('vault-none').textContent = found.length > 0 ? '' : all.length > 0 ? 'Nothing matches that.' : 'Nothing here yet. Add a login, or import the ones you have in another password manager.';
}
$('find').oninput = list;

const pick = (name, value) => { for (const box of document.getElementsByName(name)) box.checked = box.value === value; };
const picked = (name) => [...document.getElementsByName(name)].find((box) => box.checked)?.value;

async function look(id) {
  edit(await data('item', { id }));
}
function edit(given) {
  item = given;
  $('item-form').reset();
  say('');
  sure = false;
  $('item-delete').textContent = 'Delete it';
  $('item-delete').hidden = !item;
  $('item-title').textContent = item ? item.name : 'Add one';
  $('item-kind').hidden = Boolean(item);
  pick('kind', item?.kind ?? 'login');
  $('item-name').value = item?.name ?? '';
  $('item-sites').value = item?.sites.join(' ') ?? '';
  $('item-user').value = item?.username ?? '';
  $('item-value').value = item?.value ?? '';
  $('item-code-now').hidden = !item?.code;
  $('item-seed-part').hidden = Boolean(item?.code);
  $('item-code').value = item?.code ?? '';
  $('item-passkeys').textContent = item?.passkeys ? 'It also has a passkey. That stays in Matcha.' : '';
  $('item-tags').replaceChildren(...tagBoxes('tag', item ? item.tags ?? [] : picksOnly()));
  $('item-note').value = item?.note ?? '';
  pick('who', item?.only_me ? 'only-me' : 'agents');
  $('item-env-list').replaceChildren(...environments.map(({ env, only_me }) => {
    const line = made('label', undefined, { className: 'pick' });
    const box = made('input', undefined, { type: 'checkbox', name: 'env', value: env, checked: item ? item.environments.includes(env) : env === 'main' });
    line.append(box, made('span', env + (env === 'main' ? ', the everyday one' : only_me ? ', only me' : '')));
    return line;
  }));
  $('item-past').hidden = !item?.past.length;
  $('item-past-list').replaceChildren(...(item?.past ?? []).flatMap(({ value, until }, at) => {
    const field = made('input', undefined, { id: 'past-' + at, readOnly: true, value });
    const row = made('div', undefined, { className: 'row tight' });
    row.append(field, copyButton(() => value, 'the old one'));
    return [made('label', 'Until ' + new Date(until).toLocaleDateString(), { htmlFor: field.id }), row];
  }));
  // There is nothing to copy yet.
  for (const button of $('item-form').querySelectorAll('[data-copy]')) button.hidden = !item;
  fit();
  show('item');
  if (!item) $('item-name').focus();
}
/** Shows only the fields that make sense for what is picked. */
function fit() {
  const isLogin = picked('kind') === 'login';
  $('item-user-part').hidden = !isLogin;
  $('item-code-part').hidden = !isLogin;
  $('item-value-name').textContent = isLogin ? 'Password' : 'Key';
  $('item-make').hidden = !isLogin;
  $('item-envs').hidden = picked('who') === 'only-me';
}
$('item-form').addEventListener('change', fit);
$('item-name').addEventListener('change', () => {
  $('item-name').value = $('item-name').value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
});

const makeOne = made('button', 'Make one', { type: 'button', id: 'item-make' });
makeOne.onclick = () => {
  const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789-_!';
  let text = '';
  while (!/[a-z]/.test(text) || !/[A-Z]/.test(text) || !/[0-9]/.test(text) || !/[-_!]/.test(text)) {
    text = '';
    while (text.length < 24) {
      const [at] = crypto.getRandomValues(new Uint8Array(1));
      // Bigger ones would make some letters more likely than others.
      if (at < 256 - (256 % letters.length)) text += letters[at % letters.length];
    }
  }
  $('item-value').value = text;
};
$('item-value').parentElement.append(copyButton(() => $('item-value').value, 'it'), makeOne);
$('item-user').parentElement.append(copyButton(() => $('item-user').value, 'the user name'));
$('item-code').parentElement.append(copyButton(() => $('item-code').value, 'the code'));

sent($('item-form'), async () => {
  const kind = picked('kind'), only_me = picked('who') === 'only-me';
  await call('save', {
    id: item?.id,
    kind,
    only_me,
    name: $('item-name').value,
    sites: $('item-sites').value.toLowerCase().split(/[\\s,]+/).filter(Boolean),
    username: (kind === 'login' && $('item-user').value.trim()) || undefined,
    value: $('item-value').value || undefined,
    note: $('item-note').value.trim() || undefined,
    tags: [...ticked('tag'), ...$('item-new-tags').value.split(',')],
    code: (kind === 'login' && $('item-seed').value.trim()) || undefined,
    no_code: $('item-no-code').checked || undefined,
    environments: only_me ? item?.environments ?? [] : ticked('env'),
  });
  await opened();
});
let sure = false;
$('item-delete').onclick = async () => {
  if (!sure) { sure = true; $('item-delete').textContent = 'Really delete it? Nobody can undo that'; return; }
  try { await call('delete', { id: item.id }); await opened(); } catch (error) { say(error.message); }
};

function moved(what, { count, left_out }, note) {
  $('moved-title').textContent = what + (count === 1 ? ' 1 login' : ' ' + count + ' logins');
  $('moved-note').textContent = note;
  $('moved-left').hidden = left_out.length === 0;
  $('moved-list').replaceChildren(...left_out.map(({ name, why }) => made('li', name + ': ' + why)));
  show('moved');
}
sent($('import-form'), async () => {
  const text = await $('import-file').files[0].text();
  const now = await data('import', { text, only_me: picked('import-who') === 'only-me' });
  $('import-form').reset();
  moved('Imported', now, 'Now delete that file. Anyone who finds it can read all your passwords.');
});
/** Says what is about to go in the file. One login can be for many projects, so that may surprise. */
function fitExport() {
  const tags = picked('export') === 'tags' ? ticked('export-tag') : undefined;
  const names = all.filter((one) => one.has.some((what) => what !== 'passkey') && (!tags || one.tags?.some((tag) => tags.includes(tag)))).map(({ name }) => name);
  $('export-tags').hidden = !tags;
  $('export-names').textContent = tags?.length === 0 ? 'Pick one or more.' : (names.length === 1 ? '1 login' : names.length + ' logins') + (tags && names.length > 0 ? ': ' + names.join(', ') : '');
  return tags;
}
$('export-what').addEventListener('change', fitExport);
sent($('export-form'), async () => {
  const tags = fitExport();
  if (tags?.length === 0) throw new Error('Pick a tag first, or take everything.');
  const now = await data('export', { password: $('export-password').value, tags });
  $('export-form').reset();
  const file = 'matcha-' + (tags ? tags.join('-').slice(0, 60) : 'logins') + '.csv';
  const href = URL.createObjectURL(new Blob([now.text], { type: 'text/csv' }));
  made('a', undefined, { href, download: file }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
  moved('Exported', now, 'The file is ' + file + ', where your browser saves things. Import it in the other place, and then delete it.');
});
sent($('password-form'), async () => {
  const password = $('password-new').value;
  await call('password', { old: $('password-old').value, password });
  $('password-form').reset();
  await enter(password);
});
sent($('renew-form'), async () => {
  const { recovery } = await data('renew', { password: $('renew-password').value });
  $('renew-form').reset();
  forget();
  paper(recovery, start);
});

$('vault-add').onclick = () => edit(undefined);
$('vault-import').onclick = () => { say(''); show('import'); };
$('vault-export').onclick = () => {
  say('');
  $('export-tags').replaceChildren(...tagBoxes('export-tag', picksOnly()));
  $('export-what').hidden = allTags().length === 0;
  pick('export', picksOnly().length > 0 ? 'tags' : 'all');
  fitExport();
  show('export');
  $('export-password').focus();
};
$('vault-settings').onclick = () => { say(''); show('settings'); };
$('vault-lock').onclick = async () => {
  try { await call('lock'); forget(); await gate(); } catch (error) { say(error.message); }
};
for (const button of document.querySelectorAll('[data-back]')) button.onclick = () => { say(''); start(); };
`;

export const vaultPage = makePage('Your vault', body, script);
