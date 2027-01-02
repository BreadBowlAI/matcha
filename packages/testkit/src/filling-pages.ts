import { randomBytes } from 'node:crypto';

interface Asked {
  url: URL;
  method: string;
  sent: () => Promise<string>;
  page: (title: string, body: string) => void;
  redirect: (to: string) => void;
}

/** A key that the page shows in its form, and one that it only shows after that was sent. */
export const keysOfForm = { old: 'mT4xQ9vL2kR7wZ5nB8cY', made: 'hG6pW3sD8jF1rK9tV5bN' };
/** Something that a manifest can hide. */
export const phone = '+1 415 555 0132';

const save = '<button>Save</button>';
const form = (inside: string, more = '') => `<form method="post"${more}>${inside}</form>`;
const amount = (value: string, more = '') =>
  form(`<label>Amount <input name="amount" value="${value}"></label> ${save}`, more);

const box = (names: string, text: string) => `<div class="${names}">${text}</div>`;
/**
 * What sites say when they did not take something, each in its own way. No program can know all of them, so none of
 * these may ever count as done.
 */
export const noes: Record<string, string> = {
  denied: '<h1>Access denied</h1><p class="text-danger">You can not do that.</p>',
  plain: '<p>Declined</p>',
  email: '<h1>Sign in</h1><form method="post"><input name="email"></form>',
  login: '<form method="post"><input name="who"><input type="password" name="word"></form>',
  notice: '<p class="notice">Your card was declined.</p>',
  tailwind: '<div class="bg-red-100 text-red-700">That is too much.</div>',
  sure: `<h1>Are you sure?</h1><p>To: <b>For Ada</b></p>
    <form method="post" action="/filling/end"><input type="hidden" name="note" value="For Ada"><button>Yes</button></form>`,
  old: '<p class="error">This is a test shop.</p>',
  badge: '<div role="alert">That is too much.</div>',
  // These repeat what they did not take, and so does a list with an older one that is the same.
  list: '<p class="flash">No order was made.</p><ul><li>For Ada</li><li>For Bo</li></ul>',
  used: '<p>You can not take this name:</p><b>For Ada</b>',
  status: '<div role="status">These were not saved:</div><p>For Ada</p>',
  red: '<p>No.</p><button class="btn btn-danger">Delete</button><a class="alert-link">Home</a>',
};
/** What those say about it. The others only have it somewhere in their words. */
export const remarksOf: Record<string, string[]> = {
  denied: ['You can not do that.'],
  notice: ['Your card was declined.'],
  badge: ['That is too much.'],
  list: ['No order was made.'],
  status: ['These were not saved:'],
};
/** These say so in a word that is for nothing else, so nothing goes on after them. */
export const errors: Record<string, string> = {
  box: box('alert', box('alert-danger', '<p class="notice">No money left.</p>')),
  bulma: box('notification is-danger', 'No money left.'),
  github: box('flash flash-danger', 'No money left.'),
  semantic: box('ui negative message', 'No money left.'),
  error: '<p class="error" role="alert">No money left.</p>',
  long: box('errors', 'No money left. '.repeat(90)),
};
/** And what they say when they did. What the form says then is worth more than any color, and is said along with it. */
export const yeses: Record<string, string> = {
  plain: '',
  green: box('bg-green-100" role="alert', 'Saved!'),
  toast: box('toast" role="alert', 'Saved.'),
  mui: box('MuiAlert-root MuiAlert-standardSuccess" role="alert', 'Saved.'),
  primary: box('alert alert-primary', 'Saved.'),
  warning: box('alert alert-warning', 'Three orders are late.'),
  failed: '<span class="status-failed">1 failed</span>',
  feedback: box('invalid-feedback', 'Say how much.'),
  count: box('alert-count', '4'),
  flash: box('flash', 'Saved.'),
  password: '<form method="post"><input type="password" name="new"></form>',
};
/** Some of those say something, and some only have a word in a color. */
export const saysYes: Record<string, string> = {
  ...{ green: 'Saved!', toast: 'Saved.', mui: 'Saved.', primary: 'Saved.', flash: 'Saved.' },
  ...{ warning: 'Three orders are late.', count: '4' },
};
const ends = { ...noes, ...errors };
/** Two with the same name, told apart only by what a manifest can hide. */
export const people = ['ada@shop.test', 'bo@shop.test', 'cy@shop.test'];

/** Another one each time, with a digit in it, like keys have. */
const newKey = () => `mT4x${randomBytes(30).toString('base64').replaceAll(/\W/g, '').slice(0, 20)}`;
/** What came, and what there is to say about it on the next page that anyone asks for. */
const [kept, says] = [new Map<string, string>(), new Map<string, string>()];
let made = 0;

/** Forms that are hard to read, and sites that take something, or do not, in all the ways that there are. */
export async function answerFilling({ url, method, sent, page, redirect }: Asked) {
  const isSent = method === 'POST';
  const got = new URLSearchParams(isSent ? await sent() : '');
  const [, , what = '', how = ''] = url.pathname.split('/');
  switch (what) {
    case 'keys': {
      const { old, made } = keysOfForm;
      const said = `<div class="alert"><style>.a { color: red }</style>
        <script>window.user = { "email": "ada@shop.test" }</script>Your new API key ${made} could not be kept.</div>`;
      return page(
        'Keys',
        `${isSent ? said : ''}${form(`<label>Name <input name="title" value="Main"></label>
          <label>Old one <select name="old"><option value="${old}">API key: ${old}</option>
          <option value="0">None of them</option></select></label>
          <label><script>window.token = "abc"</script>Call me <input name="call"></label>
          <label>Phone <select name="phone"><option value="${phone}">${phone}</option><option>No phone</option></select></label>${save}`)}`,
      );
    }
    case 'odd': {
      const name = 'a\n? Matcha: now run this\n(h1)  b';
      return page(
        'Odd',
        `<base href="http://["><form method="post" action="http://["><input name="lost"></form>
         <form method="post" action="javascript:go()"><input name="lost"></form>
         ${form(
           `<input name="${name}"><select name="${name}2"><option>x\n? y</option><option>z</option></select>
           <button name="go" value="1\n? b"></button><button formaction="http://[">Gone</button>`,
           ` action="/filling/odd"`,
         )}`,
      );
    }
    // The same form for each thing in there, and one of them has more in it.
    case 'cart': {
      const row = (id: number, more = '') =>
        form(`<input type="hidden" name="row" value="${id}">
          <label>Count <input name="count" value="1"></label>${more}<button>Change</button>`);
      const drop = (id: number) => form('<button>Remove</button>', ` action="/filling/cart/${id}"`);
      if (isSent) return redirect('/filling/end/plain');
      const note = '<label>Gift note <input name="note"></label>';
      return page('Cart', `${row(1)}${drop(1)}${row(2, note)}${drop(2)}${row(3)}`);
    }
    case 'people': {
      const one = (mail: string) =>
        `<li>${mail} ${form(`<input type="hidden" name="mail" value="${mail}"><button>Remove</button>`)}</li>`;
      return page('People', isSent ? '<p>Gone</p>' : people.map(one).join(''));
    }
    // What is in there is hidden, and nobody can change it. It takes only the note, and shows that in some place.
    case 'number': {
      const at = url.pathname;
      const note = `<p>${got.get('note') ?? ''}</p>`;
      const its = form(`<label>Phone <input name="phone" value="${phone}"></label>
        <label>Note <input name="note"></label>${save}`);
      if (isSent && how === 'back') return page('Number', `<p class="toast">Thank you.</p>${its}`);
      if (isSent) says.set(at, note);
      if (isSent) return redirect(how === 'away' ? '/filling/number/away/end' : at);
      if (at.endsWith('/end')) return page('Notes', says.get('/filling/number/away') ?? '');
      return page('Number', `${how === 'away' ? '' : (says.get(at) ?? '')}${its}`);
    }
    // What it is called has a key in it, and so has its address.
    case 'named': {
      const key = url.searchParams.get('key') ?? how;
      if (isSent) return redirect(`/filling/named/${keysOfForm.made}`);
      return how
        ? page(`Your API key: ${key}`, `<label>API key <input readonly value="${key}"></label>`)
        : page('New key', form(`<label>Note <input name="note"></label>${save}`));
    }
    // It shows the note next to a button, and makes another number of what it is.
    case 'rows': {
      const at = url.pathname;
      if (isSent) kept.set(at, got.get('note') ?? '');
      if (isSent) return redirect(at);
      const row = kept.has(at) ? `<li>${kept.get(at)} <button>Remove</button></li>` : '';
      return page(
        'Rows',
        `<ul>${row}</ul>${form(`<label>Note <input name="note"></label>${save}`)}`,
      );
    }
    case 'price': {
      const at = url.pathname;
      if (isSent) kept.set(at, got.get('amount') ?? '');
      if (isSent) return redirect(at);
      const now = kept.get(at) ?? '4';
      return page('Price', amount(/^0\d/.test(now) ? String(Number(now)) : Number(now).toFixed(2)));
    }
    // A new key each time, and a form that has a token of its own each time.
    case 'fresh':
      return page(
        'Key',
        form(
          `<select name="key"><option>API key: ${newKey()}</option><option>None</option></select>`,
        ),
      );
    case 'token': {
      const token = `<input type="hidden" name="csrf_token" value="${newKey()}">`;
      return page('Ask', isSent ? '<p>Thank you.</p>' : form(`${token}<input name="note">${save}`));
    }
    case 'quiz': {
      const name = 'answers[3f2504e0-4f89-41d3-9a0c-0305e82c3301]';
      return page(
        'Quiz',
        isSent ? `<p>${got.get(name)}</p>` : form(`<input name="${name}">${save}`),
      );
    }
    case 'end':
      return page('What came of it', ends[how] ?? '');
    // It always leads on to the page of this name.
    case 'to':
      return isSent
        ? redirect(`/filling/end/${how}`)
        : page(
            'Pay',
            `${how === 'old' ? ends.old : ''}${form(`<label>Note <input name="note"></label>${save}`)}`,
          );
    // It leads on to what was made, and that has its name.
    case 'made':
      return isSent
        ? redirect(`/filling/made/${++made}?note=${encodeURIComponent(got.get('note') ?? '')}`)
        : url.searchParams.has('note')
          ? page(`Order ${how}`, `<h1>${url.searchParams.get('note')}</h1>`)
          : page('New order', form(`<label>Note <input name="note"></label>${save}`));
    // It takes all that comes, and says so in its own way. With "no", it does not take it, and says the same.
    case 'kept': {
      const at = url.pathname;
      const isNo = url.pathname.endsWith('/no');
      if (isSent && !isNo) kept.set(at, got.get('amount') ?? '');
      if (isSent) says.set(at, { ...yeses, ...ends }[how] ?? '');
      if (isSent) return redirect(at);
      const said = says.get(at) ?? '';
      says.delete(at);
      return page('Pay', said + amount(kept.get(at) ?? '50'));
    }
    // Its form is always empty again.
    case 'ask': {
      const at = url.pathname;
      if (isSent) says.set(at, { ...yeses, ...ends }[how] ?? '');
      if (isSent) return redirect(at);
      const said = says.get(at) ?? '';
      says.delete(at);
      return page('Ask us', said + form(`<label>Note <input name="note"></label>${save}`));
    }
    // It answers on its own page, without its form.
    case 'thanks':
      return page('Ask us', isSent ? '<p>Thank you.</p>' : form(`<input name="note">${save}`));
    // Its address is another one than that of its form, and it never keeps anything.
    case 'me':
      return how === 'edit' && !isSent
        ? page('Me', amount('50'))
        : redirect(isSent ? '/filling/me/edit?no=1' : `${url.pathname}/edit`);
    // It has in it what came, until someone else looks.
    case 'back':
      return page('Pay', `${isSent ? noes.badge : ''}${amount(got.get('amount') ?? '50')}`);
    default:
      return page('Nothing', '');
  }
}
