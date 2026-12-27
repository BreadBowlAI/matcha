import { textOf } from './fields.ts';
import type { Manifest, Rule } from './manifest.ts';
import type { Asking, Doing, Own, Shortcut } from './shortcuts.ts';

const quoted = (text: string) => `'${text.replaceAll(/['\\]/g, '\\$&')}'`;

const codeOf = ({ hide, linksTo }: Rule) =>
  `${hide}${linksTo === undefined ? '' : `.linksTo(${quoted(linksTo)})`}.hide()`;

/** Some are called something else by whoever writes one. */
const verbOf = ({ do: verb }: Doing) =>
  verb === 'set' || verb === 'own' ? 'fill' : verb === 'key' ? 'press' : verb;
const named = (one: string) => (/^[a-z_]\w*$/i.test(one) ? one : quoted(one));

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
  if (step.do === 'get') return writeAsking(step);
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

/** get('/search.json?q=tea', { title: 'items[].title' }) */
export function writeAsking({ address, fields, headers }: Asking): string {
  const group = (all: [string, string][]) =>
    `{ ${all.map(([name, code]) => `${named(name)}: ${code}`).join(', ')} }`;
  const read = Object.entries(fields).map(([name, path]): [string, string] => [
    name,
    quoted(textOf(path)),
  ]);
  const sent = Object.entries(headers).map(([name, value]): [string, string] => [
    name,
    typeof value === 'string' ? quoted(value) : `cookie(${quoted(value.cookie)})`,
  ]);
  const more = sent.length > 0 ? `, { headers: ${group(sent)} }` : '';
  return `get(${quoted(address)}, ${group(read)}${more})`;
}

/** The words that a step needs from Matcha. */
const wordsIn = (step: Doing): string[] => {
  const own = /, (my|password|code|passkey)\.[^']*\)$/.exec(stepOf(step))?.[1];
  const cookies = step.do === 'get' ? Object.values(step.headers) : [];
  return [
    verbOf(step),
    ...(step.do === 'maybe' ? step.steps.flatMap(wordsIn) : own ? [own] : []),
    ...(cookies.some((one) => typeof one !== 'string') ? ['cookie'] : []),
  ];
};

/** One of them, with what to call it before. */
const listOf = (called: string, { about, steps }: Shortcut, space: string) => [
  ...(about?.split('\n').map((line) => `${space}// ${line}`) ?? []),
  `${space}${called}: [`,
  ...steps.map((step) => `${space}  ${stepOf(step)},`),
  `${space}],`,
];

function groupOf(called: string, all: Shortcut[]): string[] {
  if (all.length === 0) return [];
  const [only] = all;
  if (only?.name === '') return listOf(called, only, '  ');
  return [`  ${called}: {`, ...all.flatMap((one) => listOf(named(one.name), one, '    ')), '  },'];
}

/** The code for a manifest, the way that people would write it. */
export function writeManifest(manifest: Manifest): string {
  const { site, everywhere, pages, signIn, signUp, shortcuts } = manifest;
  const all = [...everywhere, ...pages.flatMap(({ rules }) => rules)].map(({ hide }) => hide);
  const steps = [...signIn, ...signUp, ...shortcuts].flatMap((one) => one.steps.flatMap(wordsIn));
  const used = [...new Set([...all, ...steps, 'site'])].sort();
  return [
    `import { ${used.join(', ')} } from 'matcha';`,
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
   * wherever it is. What it reads can go in the blanks of the steps after it. "matcha network t1 --find
   * <text>" says where a page has its words from.
   */
  export function get(
    address: \`/\${string}\` | \`https://\${string}\` | \`{\${string}\`,
    fields: Record<string, string>,
    more?: { headers: Record<string, string | Cookie> },
  ): Step;
  interface Cookie {
    readonly cookie: true;
  }
  /** What this cookie of the site holds, for a header: { headers: { 'x-csrf-token': cookie('csrf') } }. */
  export function cookie(name: string): Cookie;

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
}
`;
