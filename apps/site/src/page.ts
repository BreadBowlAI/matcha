import { readFileSync } from 'node:fs';
import { C } from './colours.ts';
import { icon, logo, logoBox, on } from './logo.ts';
import * as scenes from './scenes.ts';
import { talks } from './talks.ts';

// Puts the homepage together in one file. `page.html` has the words. Where it needs something from
// here, it has a comment with the name, like <!-- logo green -->.

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const plain = (words: string) =>
  words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const pictures: Record<string, scenes.Scene | undefined> = { ...scenes };
const logos: Record<string, Parameters<typeof logo>[0] | undefined> = on;

/** What can stand in for a comment. The rest of the comment is `more`. */
const parts: Record<string, (more: string) => string | undefined> = {
  style: () => {
    const colours = Object.entries(C).map(([name, colour]) => `--${name}: ${colour};`);
    return `<style>\n:root { ${colours.join(' ')} }\n${read('page.css')}</style>`;
  },
  script: () => `<script type="module">\n${read('script.js')}</script>`,

  /** The browser tab. It is tiny, so there is less space around the whisk. */
  icon: () => {
    const drawing = icon(C.matcha, { tile: C.ink, scale: 1.28 });
    const file = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${drawing}</svg>`;
    return `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(file)}">`;
  },
  /** The logo, for a part of the page that is light, green or dark. It goes back to the top. */
  logo: (page) => {
    const colours = logos[page];
    if (!colours) return;
    const drawing = `<svg viewBox="${logoBox}" aria-hidden="true">${logo(colours)}</svg>`;
    return `<a class="logo" href="#top" aria-label="Matcha">${drawing}</a>`;
  },

  /** A picture. Its name is also its class, and other classes can follow. */
  scene: (classes) => {
    const [name = ''] = classes.split(' ');
    const picture = pictures[name];
    if (!picture) return;
    const { width, height, label, draw } = picture;
    const seen = label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"';
    return `<svg viewBox="0 0 ${width} ${height}" class="${classes}" ${seen}>${draw()}</svg>`;
  },
  /** A few parts of a picture that is on the page already, close up, for small screens. */
  crop: (more) => {
    const [names = '', box] = more.split(' in ');
    const uses = names.split(' ').map((name) => `<use href="#${name}"/>`);
    return `<svg viewBox="${box}" class="crop" aria-hidden="true">${uses.join('')}</svg>`;
  },

  says: () =>
    talks
      .map(
        ({ say }, i) =>
          `<button type="button" aria-pressed="${i === 0}" aria-controls="turn${i}">${say}</button>`,
      )
      .join('\n'),
  turns: () =>
    talks
      .map(({ types, answers, big, note }, i) => {
        const lines = answers.split('\n').map((line) => `<span>${plain(line)}\n</span>`);
        return `<div class="turn" id="turn${i}"${i ? ' hidden' : ''}>
<div class="card types"><h3>Your agent types</h3><pre><code>${plain(types)}</code></pre></div>
<div class="card gets"><h3>Matcha answers</h3><pre><code>${lines.join('')}</code></pre><p class="big">${big}</p><p>${note}</p></div>
</div>`;
      })
      .join('\n'),
};

export const page = () =>
  read('page.html').replace(/<!-- (\w+) ?(.*?) ?-->/g, (comment, name, more) => {
    const part = parts[name]?.(more);
    if (part === undefined) throw new Error(`Nothing stands in for ${comment} in page.html`);
    return part;
  });
