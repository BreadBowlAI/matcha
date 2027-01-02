import { groupsIn, type Path, textOf } from './fields.ts';
import type { Manifest, Rule } from './manifest.ts';
import type { Asking, Sending, Sent } from './sending.ts';
import { type Doing, isAsking, type Own, type Shortcut } from './shortcuts.ts';

/** On one line, whatever is in it. */
const quoted = (text: string) =>
  `'${JSON.stringify(text).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;

const codeOf = ({ hide, linksTo }: Rule) =>
  `${hide}${linksTo === undefined ? '' : `.linksTo(${quoted(linksTo)})`}.hide()`;

/** Some are called something else by whoever writes one. */
const verbOf = ({ do: verb }: Doing) =>
  verb === 'set' || verb === 'own' ? 'fill' : verb === 'key' ? 'press' : verb;
export const named = (one: string) => (/^[a-z_]\w*$/i.test(one) ? one : quoted(one));

const owns: Record<Own, string> = {
  email: 'my.email',
  username: 'my.username',
  password: 'my.password',
  code: 'my.code',
  'new password': 'password.new()',
  'code from email': 'code.fromEmail()',
};
const passkeys = { mine: 'my.passkey', new: 'passkey.new()' };

function stepOf(step: Doing): string {
  if (isAsking(step)) return writeAsking(step);
  if (step.do === 'maybe') return `maybe(${step.steps.map(stepOf).join(', ')})`;
  if (step.do === 'own') {
    const own = step.length ? `password.new(${step.length})` : owns[step.what];
    return `fill(${quoted(step.name)}, ${own})`;
  }
  if (step.do === 'click' && step.passkey) {
    return `click(${quoted(step.name)}, ${passkeys[step.passkey]})`;
  }
  const { do: _, ...given } = step;
  return `${verbOf(step)}(${Object.values(given).map(quoted).join(', ')})`;
}

/** { title: 'items[].title' } */
function groupOfAll<T>(all: Record<string, T>, write: (one: T) => string): string {
  const written = Object.entries(all).map(([name, one]) => `${named(name)}: ${write(one)}`);
  return written.length > 0 ? `{ ${written.join(', ')} }` : '{}';
}

function sentOf(sent: Sent): string {
  if (typeof sent === 'string') return quoted(sent);
  if (Array.isArray(sent)) return `[${sent.map(sentOf).join(', ')}]`;
  if (typeof sent !== 'object' || sent === null) return String(sent);
  if ('all' in sent) return groupOfAll(sent.all, sentOf);
  if ('written' in sent) {
    return `${sent.written}(${[sent.of, ...(sent.rest ? [sent.rest] : [])].map(sentOf).join(', ')})`;
  }
  const [[word, text] = ['', '']] = Object.entries(sent);
  return `${word}(${quoted(text)})`;
}

/**
 * get('/search.json?q=tea', { title: 'items[].title' }), or
 * send('POST /api/comments', { text: 'Hi' }, { read: { id: 'id' } })
 */
export function writeAsking(step: Asking | Sending): string {
  const { method, address, query, fields, headers, body } = step;
  const { own, lists } = groupsIn(fields);
  const pathOf = (path: Path) => quoted(textOf(path));
  const read = groupOfAll({ ...own, ...Object.fromEntries(lists) }, (one) =>
    Array.isArray(one) ? pathOf(one) : groupOfAll(one, pathOf),
  );
  const isSending = step.do === 'send';
  const more = [
    ...(isSending && Object.keys(fields).length > 0 ? [`read: ${read}`] : []),
    ...(query ? [`query: ${groupOfAll(query, sentOf)}`] : []),
    ...(Object.keys(headers).length > 0 ? [`headers: ${groupOfAll(headers, sentOf)}`] : []),
    ...(!isSending && body !== undefined ? [`body: ${sentOf(body)}`] : []),
  ];
  const to = quoted(method ? `${method} ${address}` : address);
  const given = !isSending
    ? [to, read]
    : step.isOfPage
      ? [quoted(address), sentOf(typeof body === 'object' && body && 'of' in body ? body.of : null)]
      : [to, ...(body !== undefined || more.length > 0 ? [sentOf(body ?? null)] : [])];
  return `${step.do}(${[...given, ...(more.length > 0 ? [`{ ${more.join(', ')} }`] : [])].join(', ')})`;
}

/** The words that a step needs from Matcha. */
export const wordsIn = (step: Doing): string[] => {
  const code = stepOf(step);
  if (isAsking(step)) {
    // What is in quotes is not a word of ours.
    const bare = code.replaceAll(/'(?:[^'\\]|\\.)*'/gs, '');
    const all = ['cookie', 'page', 'number', 'form', 'parts', 'json'];
    return [step.do, ...all.filter((word) => new RegExp(`\\b${word}\\(`).test(bare))];
  }
  const own = /, (my|password|code|passkey)\.[^']*\)$/.exec(code)?.[1];
  return [verbOf(step), ...(step.do === 'maybe' ? step.steps.flatMap(wordsIn) : own ? [own] : [])];
};

const WIDE = 100;
/** Code that is too long for one line, with each part between its brackets on a line of its own. */
function laidOut(code: string, space: string): string[] {
  const all = [space + code];
  if (space.length + code.length <= WIDE) return all;
  const commas: number[] = [];
  let [depth, open] = [0, -1];
  for (const { 0: sign, index } of code.matchAll(/'(?:[^'\\]|\\.)*'|[([{}\]),]/gs)) {
    if (sign === ',' && depth === 1) commas.push(index);
    if (/^[([{]$/.test(sign) && depth++ === 0) open = index;
    if (!/^[)\]}]$/.test(sign) || --depth > 0) continue;
    const starts = [open, ...commas].map((at) => at + 1);
    const parts = starts.map((from, at) => code.slice(from, commas[at] ?? index).trim());
    return [
      space + code.slice(0, open + 1),
      ...parts.flatMap((part) => laidOut(`${part},`, `${space}  `)),
      space + code.slice(index),
    ];
  }
  return all;
}

/** One of them, with what to call it before. */
export const listOf = (called: string, { about, steps }: Shortcut, space: string): string[] => [
  ...(about?.split('\n').map((line) => `${space}// ${line}`) ?? []),
  `${space}${called}: [`,
  ...steps.flatMap((step) => laidOut(`${stepOf(step)},`, `${space}  `)),
  `${space}],`,
];

function groupOf(called: string, all: Shortcut[]): string[] {
  if (all.length === 0) return [];
  const [only] = all;
  if (only?.name === '') return listOf(called, only, '  ');
  return [`  ${called}: {`, ...all.flatMap((one) => listOf(named(one.name), one, '    ')), '  },'];
}

export const importOf = (words: string[]): string =>
  `import { ${[...new Set(words)].sort().join(', ')} } from 'matcha';`;

/** The code for a manifest, the way that people would write it. */
export function writeManifest(manifest: Manifest): string {
  const { site, everywhere, pages, signIn, signUp, shortcuts } = manifest;
  const all = [...everywhere, ...pages.flatMap(({ rules }) => rules)].map(({ hide }) => hide);
  const steps = [...signIn, ...signUp, ...shortcuts].flatMap((one) => one.steps.flatMap(wordsIn));
  return [
    importOf([...all, ...steps, 'site']),
    '',
    `export default site(${quoted(site)}, {`,
    ...(everywhere.length > 0 ? [`  everywhere: [${everywhere.map(codeOf).join(', ')}],`] : []),
    ...(pages.length > 0
      ? [
          '  pages: {',
          ...pages.flatMap(({ address, rules }) => [
            `    ${quoted(address)}: {`,
            ...rules.map((rule) => `      ${named(rule.name ?? rule.hide)}: ${codeOf(rule)},`),
            '    },',
          ]),
          '  },',
        ]
      : []),
    ...groupOf('signIn', signIn),
    ...groupOf('signUp', signUp),
    ...groupOf('shortcuts', shortcuts),
    '});',
    '',
  ].join('\n');
}

/** What an editor has to know to help with writing one. Nothing in here ever runs. */
export const types = `// Matcha writes this file, for your editor. What you change in here is lost.
declare module 'matcha' {
  /** Hidden from the agent: on pages, in screenshots, and in what the site's API answers. */
  interface Hidden {
    readonly hidden: true;
  }

  interface Thing {
    /** The agent sees that it is there, and not what it is. It can still click on it. */
    hide(): Hidden;
  }

  interface Image extends Thing {
    /**
     * Only the images in a link to such an address, like "/in/*" for the photos of people. "*" stands
     * for anything, and "{person}" for one part of an address. This is about what shows in a screenshot.
     * The addresses of all images are hidden, because a photo can be in more than one place.
     */
    linksTo(address: \`/\${string}\` | \`https://\${string}\`): Thing;
  }

  /** Every picture and video. The words that describe one can still be read. */
  export const image: Image;
  /** Every email address. */
  export const email: Thing;
  /** Every phone number. */
  export const phone: Thing;

  /** One step of a shortcut. Things are called by the name that the page shows. */
  interface Step {
    readonly step: true;
  }
  /** Something that only the login has. It is filled in, and the agent never sees it. */
  interface Own {
    readonly own: true;
  }
  interface Passkey {
    readonly passkey: true;
  }

  /** What the login has: fill('Password', my.password). For signIn, and signUp has the first two. */
  export const my: {
    readonly email: Own;
    readonly username: Own;
    readonly password: Own;
    /** The code of the moment, like from an app. */
    readonly code: Own;
    /** For the button that asks for it: click('Sign in with a passkey', my.passkey). */
    readonly passkey: Passkey;
  };
  /** Makes a strong one and keeps it in the vault. password.new(16) has 16 letters. */
  export const password: { 'new'(letters?: number): Own };
  /** What the site sends in an email. Matcha stops there, and goes on when it is given the code. */
  export const code: { fromEmail(): Own };
  /** Makes one and keeps it in the vault: click('Create a passkey', passkey.new()). */
  export const passkey: { 'new'(): Passkey };

  /** Go to a page of this site: go('/in/{person}'). */
  export function go(address: \`/\${string}\` | \`https://\${string}\` | \`{\${string}\`): Step;
  /** Press something: click('Send'). click('Tea pot > Add to cart') is the one near those words. */
  export function click(name: string, passkey?: Passkey): Step;
  /** Fill in a field, pick from a list, or turn a switch 'on' or 'off': fill('Country', '{country}'). */
  export function fill(name: string, value: string | Own): Step;
  /** Press a key: press('Enter'). */
  export function press(key: string): Step;
  /** Wait until this text is there, and show the agent the lines around it: see('Total'). */
  export function see(text: string): Step;
  /**
   * Steps for what only shows up sometimes: maybe(fill('Code', my.code), click('Verify')). The step after
   * it has to be there each time. Whichever of the two shows up first says how it goes on.
   */
  export function maybe(first: Step, ...more: Step[]): Step;
  /** After the click that goes there: wait until this other site sends you back: via('google.com'). */
  export function via(site: string): Step;

  /**
   * Ask the site for its own data, as the one who is signed in, and without a page:
   * get('/search.json?q={words}', { title: 'items[].title' }). Each field has its place in the answer: [] is
   * all of a list, and makes a row of each, [0] is the first one, and ..name is all that is called that,
   * wherever it is. When the answer is a page, a selector in brackets is a name too:
   * { title: '(li.tea)[](h3)', link: '(li.tea)[](a)@href' }. What it reads can go in the blanks of the steps
   * after it. "matcha keep" writes all of this for you, from what you did in a tab, and "matcha network t1
   * --find <text>" says where a page has its words from. An answer with more than one kind of thing in it
   * gives a list of each: { teas: { name: 'teas[].name' }, shops: { name: 'shops[].name' } }. Some sites want a long question to be sent, and it
   * still changes nothing: get('POST /graphql', { … }, { body: { … } }).
   */
  export function get(
    address: \`\${'' | 'POST '}\${\`/\${string}\` | \`https://\${string}\` | \`{\${string}\`}\`,
    fields: Fields,
    more?: Along & { body?: Sent },
  ): Step;
  /**
   * Tell the site to change something, the way its own pages do, and without a page:
   * send('POST /api/comments', { post: 12, text: '{text}' }). It is sent once. When nobody can tell if it
   * got there, the shortcut stops and says so. So end with a get(…) that reads what changed. "matcha
   * network t1 --find <text>" says what a page sent when someone did it there.
   */
  export function send(
    to: \`\${'POST' | 'PUT' | 'PATCH' | 'DELETE'} \${\`/\${string}\` | \`https://\${string}\` | \`{\${string}\`}\`,
    /** What to send. With null it is nothing at all. */
    what?: Sent,
    more?: Along & {
      /** What to read from the answer. The steps after it can use it. */
      read?: Fields;
    },
  ): Step;
  /**
   * Sends the form that is on a page, without opening that page: send('/orders/12/edit', { Status: 'Sent' }). Call
   * things by the name that the page shows. What is not said stays as the page has it.
   */
  export function send(
    page: \`/\${string}\` | \`https://\${string}\` | \`{\${string}\`,
    fill: Record<string, Sent>,
    more?: Along & { read?: Fields },
  ): Step;
  type Fields = Record<string, string | Record<string, string>>;
  interface Along {
    headers?: Record<string, string | Lent>;
    /** What comes behind the "?" of the address, when that is more than a text. */
    query?: Record<string, Sent>;
  }
  type Sent = string | number | boolean | null | Lent | Count | Text | Sent[] | { [name: string]: Sent };
  interface Count {
    readonly count: true;
  }
  interface Text {
    readonly text: true;
  }
  /**
   * Sends it the way that a form on a page does: send('POST /search', form({ q: '{words}' })). With a page
   * behind it, it is the form on that page, and all else in there goes along as the page has it:
   * send('POST /tea/{id}/edit', form({ price: '{price}' }, page('/tea/{id}/edit'))).
   */
  export function form(what: Record<string, Sent>, rest?: Lent): Text;
  /** The same for a form that could have files in it, but has none: multipart/form-data. */
  export function parts(what: Record<string, Sent>, rest?: Lent): Text;
  /** Data that a site wants as a text, inside of other data: { variables: json({ id: '{id}' }) }. */
  export function json(what: Sent): Text;
  /** For a blank that the site wants as a number: { stars: number('{stars}') }. */
  export function number(blank: string): Count;
  /** What only the browser knows. It is not in this file, and the agent never sees it. */
  interface Lent {
    readonly lent: true;
  }
  /** What this cookie of the site holds: { headers: { 'x-csrf-token': cookie('csrf') } }. */
  export function cookie(name: string): Lent;
  /**
   * What this page of the site sends itself, in the same place: { headers: { 'x-api-key': page('/search') } }.
   * Matcha opens the page once and remembers it. With one of these, it can also ask another host that the
   * page asks: get('https://api.search.example/find?q={words}', …).
   */
  export function page(address: \`/\${string}\` | \`https://\${string}\`): Lent;

  /**
   * What an agent may not see of a site and of all that is below it, and shortcuts for what it does there.
   *
   * \`\`\`ts
   * export default site('linkedin.com', {
   *   everywhere: [email.hide(), phone.hide()],
   *   pages: { '/in/{person}': { photo: image.linksTo('/in/*').hide() } },
   *   shortcuts: {
   *     // person: the last part of the address of their page.
   *     message: [go('/in/{person}'), click('Message'), fill('Write a message', '{text}'), click('Send')],
   *   },
   * });
   * \`\`\`
   */
  export function site(
    name: string,
    what: {
      /** On all of its pages, and in all that its API answers. */
      everywhere?: Hidden[];
      /** Only on pages with such an address. Each thing has a name of its own. */
      pages?: Record<\`/\${string}\`, Record<string, Hidden>>;
      /**
       * Names for what takes several steps. What is different each time is a blank, like {text}. A comment
       * right above one is shown to whoever uses it, so say there what goes in the blanks.
       */
      shortcuts?: Record<string, Step[]>;
      /** How to sign in. With several ways, each has a name, and the best comes first. */
      signIn?: Step[] | Record<string, Step[]>;
      /** How to make an account. What is different each time is a blank, like {name}. */
      signUp?: Step[] | Record<string, Step[]>;
    },
  ): Hidden;

  /**
   * A program for what takes more than steps: it can look, and then decide. It is in a file of its own, and
   * not in a manifest. It can go to the sites that it names, and nowhere else: no files, no packages, no internet.
   *
   * \`\`\`ts
   * export default automation(['shop.example.com'], async ({ month }) => {
   *   const shop = on('shop.example.com');
   *   const orders = await shop.get(\`/api/orders?month=\${month}\`);
   *   return orders.filter((one) => one.total > 100);
   * });
   * \`\`\`
   *
   * matcha run orders.ts month=2027-01
   */
  export function automation(
    sites: string[],
    work: (blanks: Record<string, string>) => unknown,
  ): { readonly automation: true };
  /** One of those sites, with a tab of its own. So keep it in a name: const shop = on('shop.example.com'). */
  export function on(site: string): Site;
  interface Site {
    go(address: \`/\${string}\` | \`https://\${string}\`): Promise<void>;
    click(name: string): Promise<void>;
    /** true and false are for a switch. */
    fill(name: string, value: string | number | boolean): Promise<void>;
    press(key: string): Promise<void>;
    /** Waits for this text, and gives back the lines with it. When it does not come, the automation ends. */
    see(text: string): Promise<string>;
    /** Is this text on the page now? It does not wait for it. */
    has(text: string): Promise<boolean>;
    /** The page as text, or only what is around these words. */
    look(text?: string): Promise<string>;
    /**
     * All of the data. With fields only those: as a list when all of them are in one, and if not each by its name, and
     * what is in a list as rows. From a page it has to be fields: { title: '(h1)' }.
     */
    get(address: string, fields?: Fields | null, more?: Along & { body?: Sent }): Promise<any>;
    /** It gives what comes back, like get. */
    send(to: string, what?: Sent, more?: Along & { read?: Fields }): Promise<any>;
    close(): Promise<void>;
    /** The shortcuts of that site: shop.find({ words: 'green tea' }). */
    [shortcut: string]: (...given: any[]) => Promise<any>;
  }
}
`;
