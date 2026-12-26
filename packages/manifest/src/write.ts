import type { Manifest, Rule } from './manifest.ts';

const quoted = (text: string) => `'${text.replaceAll(/['\\]/g, '\\$&')}'`;

const codeOf = ({ hide, linksTo }: Rule) =>
  `${hide}${linksTo === undefined ? '' : `.linksTo(${quoted(linksTo)})`}.hide()`;

/** The code for a manifest, the way that people would write it. */
export function writeManifest({ site, everywhere, pages }: Manifest): string {
  const all = [...everywhere, ...pages.flatMap(({ rules }) => rules)];
  const used = [...new Set(all.map(({ hide }) => hide)), 'site'].sort();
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

  /**
   * What an agent may not see of a site, and of all that is below it.
   *
   * \`\`\`ts
   * export default site('linkedin.com', {
   *   everywhere: [email.hide(), phone.hide()],
   *   pages: { '/in/{person}': { photo: image.linksTo('/in/*').hide() } },
   * });
   * \`\`\`
   */
  export function site(
    name: string,
    hides: {
      /** On all of its pages, and in all that its API answers. */
      everywhere?: Hidden[];
      /** Only on pages with such an address. Each thing has a name of its own. */
      pages?: Record<\`/\${string}\`, Record<string, Hidden>>;
    },
  ): Hidden;
}
`;
