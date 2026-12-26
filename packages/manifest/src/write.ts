import type { Manifest, Rule } from './manifest.ts';
import type { Doing } from './shortcuts.ts';

const quoted = (text: string) => `'${text.replaceAll(/['\\]/g, '\\$&')}'`;

const codeOf = ({ hide, linksTo }: Rule) =>
  `${hide}${linksTo === undefined ? '' : `.linksTo(${quoted(linksTo)})`}.hide()`;

const verbs = { go: 'go', click: 'click', set: 'fill', key: 'press', see: 'see' } as const;
const stepOf = ({ do: verb, ...given }: Doing) =>
  `${verbs[verb]}(${Object.values(given).map(quoted).join(', ')})`;

/** The code for a manifest, the way that people would write it. */
export function writeManifest({ site, everywhere, pages, shortcuts }: Manifest): string {
  const all = [...everywhere, ...pages.flatMap(({ rules }) => rules)].map(({ hide }) => hide);
  const steps = shortcuts.flatMap((one) => one.steps.map((step) => verbs[step.do]));
  const used = [...new Set([...all, ...steps, 'site'])].sort();
  const name = (one: string) => (/^[a-z_]\w*$/i.test(one) ? one : quoted(one));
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
            ...rules.map((rule) => `      ${name(rule.name ?? rule.hide)}: ${codeOf(rule)},`),
            '    },',
          ]),
          '  },',
        ]
      : []),
    ...(shortcuts.length > 0
      ? [
          '  shortcuts: {',
          ...shortcuts.flatMap((one) => [
            ...(one.about?.split('\n').map((line) => `    // ${line}`) ?? []),
            `    ${name(one.name)}: [`,
            ...one.steps.map((step) => `      ${stepOf(step)},`),
            '    ],',
          ]),
          '  },',
        ]
      : []),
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

  /** Go to a page of this site: go('/in/{person}'). */
  export function go(address: \`/\${string}\` | \`https://\${string}\`): Step;
  /** Press something: click('Send'). click('Tea pot > Add to cart') is the one near those words. */
  export function click(name: string): Step;
  /** Fill in a field, pick from a list, or turn a switch 'on' or 'off': fill('Country', '{country}'). */
  export function fill(name: string, value: string): Step;
  /** Press a key: press('Enter'). */
  export function press(key: string): Step;
  /** Wait until this text is there, and show the agent the lines around it: see('Total'). */
  export function see(text: string): Step;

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
    },
  ): Hidden;
}
`;
