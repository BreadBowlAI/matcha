import { type Field, textIn } from '@matcha/manifest';

/**
 * Runs in the page. Finds the form that has most of these names in it, with what the site has filled in. In a
 * list only what the site itself has picked counts, and not that the first one is there when nobody picks.
 */
export function readForm({ html, names }: { html: string; names: string[] }): Field[] {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const pressed = ['button', 'submit', 'image', 'reset', 'file'];
  const all = [...root.forms].map((form) =>
    [...form.elements].flatMap((one): Field[] => {
      const isField =
        one instanceof HTMLInputElement ||
        one instanceof HTMLSelectElement ||
        one instanceof HTMLTextAreaElement;
      if (!isField || !one.name || pressed.includes(one.type)) return [];
      const isBox = one.type === 'checkbox' || one.type === 'radio';
      const isEmpty =
        one instanceof HTMLSelectElement
          ? !one.querySelector('option[selected]')
          : isBox && !(one as HTMLInputElement).checked;
      const value = isEmpty ? '' : one.value;
      return [{ name: one.name, value, isHidden: one.type === 'hidden' }];
    }),
  );
  const has = (fields: Field[]) =>
    names.filter((name) => fields.some((one) => one.name === name)).length;
  const [best = []] = all.sort((a, b) => has(b) - has(a));
  return has(best) > 0 ? best : [];
}

export interface Rest {
  pairs: [string, string][];
  /** The names of its buttons. Only the one that is pressed goes along. */
  pressed: string[];
}
interface Wanted {
  html: string;
  /** Where the page is from, because most forms are sent to an address on the same site. */
  url: string;
  /** Where it is sent to. */
  to: string;
  /** What someone fills in there. */
  names: string[];
}

/**
 * Runs in the page. All that a browser would send for a form when nobody has changed anything in it: also what
 * nobody sees, and not what is empty in a way that is never sent. Only for a form that the page itself sends
 * there. With more of them, it is the one that has most of these names. Undefined when there is none.
 */
export function readRest({ html, url, to, names }: Wanted): Rest | undefined {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const base = new URL(root.querySelector('base')?.getAttribute('href') ?? '', url);
  const placeOf = (address: string | null) => {
    const { host, pathname, search } = new URL(address || url, base);
    return host.replace(/^www\./, '') + pathname + search;
  };
  const wanted = placeOf(to);
  const all = [...root.forms].flatMap((form) => {
    // A button of it can send it somewhere else than the form itself.
    const ways = [form, ...form.querySelectorAll('[formaction]')].map((one) =>
      placeOf(one.getAttribute(one === form ? 'action' : 'formaction')),
    );
    if (form.method !== 'post' || !ways.includes(wanted)) return [];
    const pairs = [...new FormData(form)].flatMap(([name, value]): [string, string][] =>
      typeof value === 'string' ? [[name, value]] : [],
    );
    const has = names.filter((name) => pairs.some(([one]) => one === name)).length;
    const buttons = [
      ...form.querySelectorAll('button[name], input[type=submit], input[type=image]'),
    ];
    return [{ pairs, has, pressed: buttons.map((one) => one.getAttribute('name') ?? '') }];
  });
  return all.sort((a, b) => b.has - a.has)[0];
}

/** Does a form have just this in these fields? */
export const hasSame = (form: [string, string][], same: Record<string, string>): boolean =>
  Object.entries(same).every(
    ([name, text]) => form.some(([one]) => one === name) && textIn(form, name) === text,
  );

/** Was all of this saved, now that the form says this? A site may leave out a space at the end. */
export function hasKept({ pairs, pressed }: Rest, sent: [string, string][]): boolean {
  const names = [...new Set(sent.map(([name]) => name))].filter((name) => !pressed.includes(name));
  const isSame = (name: string) => textIn(pairs, name).trim() === textIn(sent, name).trim();
  return names.length > 0 && names.every(isSame);
}

/** Runs in the page. Are all of these words on that page? Also those that stand in a field. */
export function saysAll({ html, words }: { html: string; words: string[] }): boolean {
  const root = new DOMParser().parseFromString(html, 'text/html');
  for (const one of root.querySelectorAll('script, style, template, noscript')) one.remove();
  const tidy = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const fields = [...root.querySelectorAll('input:not([type=hidden])')].map(
    (one) => (one as HTMLInputElement).value,
  );
  const said = tidy([root.body.textContent, ...fields].join('\n'));
  return words.every((one) => said.includes(tidy(one)));
}
