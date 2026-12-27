import { createHash } from 'node:crypto';

/**
 * What the two pages for a person share: how they look, and the password in front of them.
 * No build step, and nothing loaded from anywhere else. Everything from an agent or a website is
 * put in as text, never as HTML.
 */

export interface Page {
  html: string;
  /** Lets this script and style run, and nothing else. */
  rules: string;
}

/** `script` says what TITLE is, what to do when it is `opened`, and when it is `broken`. */
export function makePage(title: string, body: string, script: string): Page {
  const all = `${shared}${script}start();\n`;
  const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
  return {
    html: `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${style}</style>
${gate}${body}
<script>${all}</script>
</html>`,
    rules: [
      "default-src 'none'",
      `script-src ${hash(all)}`,
      `style-src ${hash(style)}`,
      "connect-src 'self'",
      'img-src blob:',
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; '),
  };
}

const style = `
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
input + .soft, .row + .soft, .pick + .soft, div + .soft { margin-top: .6rem; }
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
.top > div:first-child { flex: 1 1 10rem; min-width: 0; }
.wide .top > div:first-child { flex-basis: 20rem; }
.top .row { margin: 0; }
#tabs { display: flex; gap: .4rem; overflow-x: auto; padding: 3px 3px .6rem; }
#tabs button, .pills button { font-size: .95rem; font-weight: 400; padding: .3rem .7rem; max-width: 16rem; overflow: hidden; text-overflow: ellipsis; }
#tabs button[aria-pressed=true], .pills button[aria-pressed=true] { border-color: var(--leaf); font-weight: 600; }
#address { font: .9rem ui-monospace, monospace; color: var(--soft); overflow-wrap: anywhere; margin-bottom: .4rem; }
#screen { display: block; width: 100%; height: auto; border: 1.5px solid var(--line); border-radius: 8px; background: #fff; cursor: default; touch-action: manipulation; min-height: 8rem; }
.row > .grow { flex: 1 1 14rem; }
.code { font: 600 1.35rem/1.7 ui-monospace, monospace; width: calc(20ch + 2rem + 4px); max-width: 100%; overflow-wrap: anywhere; background: var(--card); border: 1.5px solid var(--line); border-radius: 8px; padding: .75rem 1rem; user-select: all; }
fieldset { border: 0; padding: 0; margin: 1rem 0 0; }
legend { font-weight: 600; padding: 0; margin-bottom: .35rem; }
.pills { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .75rem; }
.picks { display: flex; flex-wrap: wrap; gap: 0 1.25rem; margin-bottom: .35rem; }
.pick { display: flex; gap: .6rem; align-items: baseline; font-weight: 400; margin: .3rem 0; }
.pick input { width: auto; flex: none; transform: translateY(.1em); }
.pick span { min-width: 0; overflow-wrap: anywhere; }
#list { list-style: none; margin: 1rem 0; padding: 0; border-top: 1.5px solid var(--line); }
#list li { border-bottom: 1.5px solid var(--line); }
#list button { display: flex; gap: .2rem 1rem; align-items: baseline; justify-content: space-between; width: 100%; text-align: left; white-space: normal; font-weight: 400; background: none; border: 0; border-radius: 8px; padding: .65rem .4rem; }
#list button:hover { background: var(--card); }
#list span { min-width: 0; overflow-wrap: anywhere; }
#list .soft { display: block; font-size: .95rem; }
.badge { flex: none; font-size: .85rem; color: var(--leaf); border: 1.5px solid currentColor; border-radius: 99px; padding: 0 .6rem; }
.note { background: var(--card); border: 1.5px solid var(--line); border-radius: 8px; padding: .75rem 1rem; }
.wide .note { margin-bottom: 1rem; }
.note h2 { margin-top: 0; }
.note p { max-width: 44rem; }
details { margin-top: 1rem; }
summary { cursor: pointer; font-weight: 600; }
h2 { font-size: 1.2rem; margin: 2.5rem 0 .5rem; }
`;

const gate = `
<main id="gate" hidden>
  <h1 id="gate-title"></h1>
  <p id="gate-say"></p>
  <form id="gate-form">
    <label for="gate-field" id="gate-label"></label>
    <input id="gate-field" type="password" autocomplete="off" required>
    <p class="stop" role="alert"></p>
    <div class="row"><button class="main">Open</button><button type="button" id="gate-forgot">I forgot it</button></div>
  </form>
</main>

<main id="forgot" hidden>
  <h1>Get back in</h1>
  <p>Take the recovery code you wrote down. It has 32 letters and numbers.</p>
  <form id="forgot-form">
    <label for="forgot-code">Recovery code</label>
    <input id="forgot-code" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
    <label for="forgot-field">New password</label>
    <input id="forgot-field" type="password" autocomplete="off" required>
    <p class="stop" role="alert"></p>
    <div class="row"><button class="main">Use it</button><button type="button" id="forgot-back">Back</button></div>
  </form>
</main>

<main id="paper" hidden>
  <h1>Write this down</h1>
  <p>This is your recovery code. If you forget your password, it is <strong>the only way back in</strong>. Nobody else can help you then, also not Matcha.</p>
  <p class="code" id="paper-code"></p>
  <p>Put it on paper, somewhere safe. You will not see it again.</p>
  <div class="row"><button class="main" id="paper-done">I wrote it down</button></div>
</main>
`;

const shared = `
const $ = (id) => document.getElementById(id);
const base = location.pathname;
const PASS = 'matcha-pass';
let pass = localStorage.getItem(PASS) ?? '';
const first = new URLSearchParams(location.hash.slice(1)).get('first') ?? undefined;
let shown = '';

async function call(name, body = {}) {
  const answer = await fetch(base + '/' + name, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + pass },
    body: JSON.stringify(body),
  });
  if (answer.ok) return answer;
  const { error } = await answer.json().catch(() => ({ error: { message: 'Matcha did not answer.' } }));
  if (error.code === 'LOCKED') { forget(); await gate(); }
  throw Object.assign(new Error(error.message), error);
}
const data = async (name, body) => (await call(name, body)).json();

function show(id) {
  for (const part of document.querySelectorAll('main')) part.hidden = part.id !== id;
  if (shown !== id) scrollTo(0, 0);
  shown = id;
}
const say = (text) => { for (const line of document.querySelectorAll('.stop')) line.textContent = text; };
function remember(given) { pass = given; localStorage.setItem(PASS, pass); }
function forget() { pass = ''; localStorage.removeItem(PASS); }

/** Runs the work of a form, once at a time, and says what went wrong. */
function sent(form, work) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const buttons = form.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    say('');
    try { await work(); } catch (error) { say(error.message); }
    for (const button of buttons) button.disabled = false;
  });
}
function made(tag, text, more) {
  const element = Object.assign(document.createElement(tag), more);
  if (text !== undefined) element.textContent = text;
  return element;
}
function copyButton(read, label) {
  const button = made('button', 'Copy', { type: 'button' });
  button.setAttribute('aria-label', 'Copy ' + label);
  button.dataset.copy = '';
  button.onclick = async () => {
    button.textContent = await navigator.clipboard?.writeText(read()).then(() => 'Copied', () => null) ?? 'Did not work';
    setTimeout(() => { button.textContent = 'Copy'; }, 2000);
  };
  return button;
}
// Everyone makes typing mistakes in a field they can't read.
for (const field of document.querySelectorAll('input[type=password]')) {
  const row = made('div', undefined, { className: 'row tight' });
  const button = made('button', 'Show', { type: 'button' });
  button.setAttribute('aria-controls', field.id);
  button.onclick = () => {
    field.type = field.type === 'password' ? 'text' : 'password';
    button.textContent = field.type === 'password' ? 'Show' : 'Hide';
  };
  field.replaceWith(row);
  row.append(field, button);
}

async function gate() {
  const { known } = await data('hello');
  $('gate-title').textContent = known ? TITLE : 'Pick a password';
  $('gate-form').hidden = !known && !first;
  $('gate-say').textContent = known
    ? 'Give your password to go on.'
    : !first
    ? 'You have no password yet. Pick it on the machine that Matcha runs on, by typing: matcha password. Then open this page again.'
    : 'First time here. Pick a password that only you know. A few words are easy to remember. It opens your vault, so do not tell the agent.';
  $('gate-label').textContent = known ? 'Your password' : 'Your new password';
  $('gate-forgot').hidden = !known;
  $('gate-field').value = '';
  show('gate');
  $('gate-field').focus();
}
function paper(code, then) {
  $('paper-code').textContent = code;
  $('paper-done').onclick = () => { $('paper-code').textContent = ''; then(); };
  show('paper');
}
async function enter(password) {
  const given = await data('enter', { password, first });
  remember(given.pass);
  if (given.recovery) paper(given.recovery, start);
  else await opened();
}
sent($('gate-form'), () => enter($('gate-field').value));
$('gate-forgot').onclick = () => { say(''); show('forgot'); $('forgot-code').focus(); };
$('forgot-back').onclick = () => { say(''); start(); };
sent($('forgot-form'), async () => {
  const password = $('forgot-field').value;
  await call('password', { recovery: $('forgot-code').value, password });
  $('forgot-form').reset();
  await enter(password);
});

async function start() {
  try {
    if (pass) await opened();
    else await gate();
  } catch (error) { if (error.code !== 'LOCKED') broken(error); }
}
`;
