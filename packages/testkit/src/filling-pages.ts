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

/** What a site can say after something was sent, each on another page. */
const ENDS: Record<string, string> = {
  ...{ alert: '<p role="alert">That is too much.</p>', plain: '<p>Your money is on its way.</p>' },
  good: '<div class="alerts"><div class="alert alert-success" role="alert">Saved it.</div></div>',
  // This is about something else, and a page can say that in red.
  red: '<h1>Orders</h1><span class="text-danger">Late</span>',
  login: '<form method="post"><input name="who"><input type="password" name="word"></form>',
  box: '<div class="alert"><div class="alert-danger"><p class="notice">No money left.</p></div></div>',
  old: '<p class="error">This is a test shop.</p>',
};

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
    case 'end':
      return page('What came of it', ENDS[how] ?? '');
    // It always leads on to the page of this name.
    case 'to':
      return isSent
        ? redirect(`/filling/end/${how}`)
        : page('Pay', amount('50') + (how === 'old' ? ENDS.old : ''));
    // Its address is another one than that of its form, and it never keeps anything.
    case 'me':
      return how === 'edit' && !isSent
        ? page('Me', amount('50'))
        : redirect(isSent ? '/filling/me/edit' : `${url.pathname}/edit`);
    // The form always says the same, whatever came.
    case 'same': {
      const said =
        got.get('amount') && { no: '<p>Declined</p>', yes: '<p class="notice">Saved</p>' }[how];
      return page('Pay', `${said || ''}${amount('50')}`);
    }
    default:
      return page('Nothing', '');
  }
}
