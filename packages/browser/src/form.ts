import {
  type Field,
  type FormField,
  type PageForm,
  pairsOf,
  type Sent,
  textIn,
} from '@matcha/manifest';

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

/** A form that a page sends to some place, with all that someone can do in it. */
export interface Rest extends PageForm {
  /** The names of its buttons. Only the one that is pressed goes along. */
  pressed: string[];
}
interface Wanted {
  html: string;
  /** Where the page is from, because most forms are sent to an address on the same site. */
  url: string;
  /** Where it is sent to. Without it, any form of the page will do. */
  to?: string | undefined;
}

/**
 * Runs in the page. All that a browser would send for a form when nobody has changed anything in it: also what
 * nobody sees, and not what is empty in a way that is never sent. Only for the forms that the page itself sends
 * there.
 */
export function readRest({ html, url, to }: Wanted): Rest[] {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const base = URL.parse(root.querySelector('base')?.getAttribute('href') ?? '', url) ?? url;
  /** Undefined when it is no address, or leads to nothing on the web, like "javascript:". */
  const wholeOf = (address: string | null) => {
    const whole = URL.parse(address || url, base);
    return whole && /^https?:$/.test(whole.protocol) ? whole : undefined;
  };
  const placeOf = (address: string | null) => {
    const whole = wholeOf(address);
    return whole && whole.host.replace(/^www\./, '') + whole.pathname + whole.search;
  };
  const wanted = to === undefined ? undefined : placeOf(to);
  const tidy = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
  const unseen =
    'script, style, template, noscript, [hidden], [style*="display:none"], [style*="display: none"]';
  /** The words that people see of it, and not those of what is in there to choose. */
  const wordsOf = (element: Element | null | undefined) => {
    if (!element) return '';
    const copy = element.cloneNode(true) as Element;
    const others = `select, textarea, datalist, ${unseen}`;
    for (const one of copy.querySelectorAll(others)) one.remove();
    return tidy(copy.textContent);
  };
  type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const labelsOf = (one: Control | HTMLButtonElement) => {
    const by = (one.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
    return [
      ...[...(one.labels ?? [])].map(wordsOf),
      ...by.map((id) => wordsOf(root.getElementById(id))),
      ...['aria-label', 'placeholder', 'title'].map((name) => tidy(one.getAttribute(name))),
    ].filter(Boolean);
  };
  const fieldsOf = (form: HTMLFormElement): FormField[] => {
    const all = new Map<string, FormField>();
    for (const one of form.elements) {
      const isField =
        one instanceof HTMLInputElement ||
        one instanceof HTMLSelectElement ||
        one instanceof HTMLTextAreaElement;
      const others = ['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password'];
      if (!isField || !one.name || others.includes(one.type)) continue;
      const isBox = one.type === 'checkbox' || one.type === 'radio';
      const inside = /\[([^[\]]+)\](?:\[\])?$/.exec(one.name)?.[1];
      const labels = labelsOf(one);
      const around = wordsOf(one.closest('fieldset')?.querySelector('legend'));
      const kind = isBox
        ? one.type === 'radio'
          ? 'one'
          : 'box'
        : one instanceof HTMLSelectElement
          ? 'pick'
          : 'text';
      const options =
        one instanceof HTMLSelectElement
          ? [...one.options].map(({ value, label }) => ({ value, text: tidy(label) }))
          : isBox
            ? [{ value: one.value, text: labels[0] ?? '' }]
            : [];
      const before = all.get(one.name);
      if (before) {
        before.options.push(...options);
        continue;
      }
      const sameName = [...form.elements].filter(
        (other) => (other as Control).name === one.name && (other as Control).type === 'checkbox',
      );
      // Many boxes of one question have a name together, and each has words of its own.
      const isMany = kind === 'one' || (kind === 'box' && sameName.length > 1);
      const called = [...(isMany ? [around] : labels), inside ?? ''].filter(Boolean);
      const always = isBox
        ? [...form.elements].flatMap((other) =>
            other instanceof HTMLInputElement && other.type === 'hidden' && other.name === one.name
              ? [other.value]
              : [],
          )
        : [];
      const names = { name: one.name, called: [...new Set(called)], around };
      all.set(one.name, { ...names, kind, options, always });
    }
    return [...all.values()];
  };
  return [...root.forms].flatMap((form) => {
    // A button of it can send it somewhere else than the form itself.
    const ways = [form, ...form.querySelectorAll('[formaction]')].map((one) =>
      placeOf(one.getAttribute(one === form ? 'action' : 'formaction')),
    );
    const to = wholeOf(form.getAttribute('action'))?.href;
    if (form.method !== 'post' || !to) return [];
    if (wanted !== undefined && !ways.includes(wanted)) return [];
    const pairs = [...new FormData(form)].flatMap(([name, value]): [string, string][] =>
      typeof value === 'string' ? [[name, value]] : [],
    );
    const fields = fieldsOf(form);
    const named = [...form.querySelectorAll('button[name], input[type=submit], input[type=image]')];
    const buttons = [...form.elements].flatMap((one) => {
      const isButton = one instanceof HTMLButtonElement || one instanceof HTMLInputElement;
      if (!isButton || one.type !== 'submit') return [];
      const text = one instanceof HTMLInputElement ? tidy(one.value) : wordsOf(one);
      const action = one.getAttribute('formaction') ?? form.getAttribute('action');
      const [label = ''] = labelsOf(one);
      const to = wholeOf(action)?.href;
      if (!to) return [];
      return [{ name: one.name, value: one.value, text: text || label, to }];
    });
    const its = { pairs, fields, buttons, to, isInParts: form.enctype === 'multipart/form-data' };
    return [{ ...its, pressed: named.map((one) => one.getAttribute('name') ?? '') }];
  });
}

/** Does a form have just this in these fields? */
export const hasSame = (form: [string, string][], same: Record<string, string>): boolean =>
  Object.entries(same).every(
    ([name, text]) => form.some(([one]) => one === name) && textIn(form, name) === text,
  );

const withoutButtons = ({ pressed }: Rest, fields: Record<string, Sent>) =>
  Object.keys(fields).filter((name) => !pressed.includes(name));

/** Was all of this saved, now that the form says this? A site may leave out a space at the end. */
export function hasKept(form: Rest, fields: Record<string, Sent>): boolean {
  return withoutButtons(form, fields).length > 0 && lostIn(form, fields).length === 0;
}

/** Does it say something else than `before`? One that says the same does not show that it took anything. */
export const hasChanged = (before: Rest, now: Rest, fields: Record<string, Sent>): boolean =>
  withoutButtons(now, fields).some(
    (name) => textIn(before.pairs, name) !== textIn(now.pairs, name),
  );

/** What the form does not say any more, by its name. */
function lostIn(form: Rest, fields: Record<string, Sent>): string[] {
  const sent = pairsOf(fields);
  const isSame = (name: string) => textIn(form.pairs, name).trim() === textIn(sent, name).trim();
  return withoutButtons(form, fields).filter((name) => !isSame(name));
}

/**
 * Many forms take something and are empty again, like one for a note. Then the page has to show it. These are the
 * texts that it has to show. Undefined when there is something that nobody would recognise there, like a box.
 */
export function textsToShow(form: Rest, fields: Record<string, Sent>): string[] | undefined {
  const sent = pairsOf(fields);
  const lost = lostIn(form, fields);
  const isText = (name: string) =>
    form.fields.some((one) => one.name === name && one.kind === 'text');
  const texts = lost.map((name) => textIn(sent, name).replace(/\s+/g, ''));
  // Something as short as "12" can be there for many reasons.
  const isClear = lost.every(isText) && texts.every(({ length }) => length > 2);
  return texts.length > 0 && isClear ? texts : undefined;
}

/** Runs in the page. How many times a page shows each of these as all that is in one place, and not in a field. */
export function timesShown({ html, texts }: { html: string; texts: string[] }): number[] {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const unseen = 'script, style, template, noscript, textarea, select, datalist';
  for (const one of root.querySelectorAll(unseen)) one.remove();
  const all = [...root.body.querySelectorAll('*')].map((one) =>
    (one.textContent ?? '').replace(/\s+/g, ''),
  );
  return texts.map((text) => all.filter((one) => one === text).length);
}

/** Runs in the page. All that someone could read on that page, also what stands in a field. */
export function textOn(html: string): string {
  const root = new DOMParser().parseFromString(html, 'text/html');
  for (const one of root.querySelectorAll('script, style, template, noscript')) one.remove();
  const fields = [...root.querySelectorAll('input:not([type=hidden])')].map(
    (one) => (one as HTMLInputElement).value,
  );
  return [root.body.textContent, ...fields].join('\n');
}

/** Something that a page says of what someone did there. "maybe" is only a color, and that can be about anything. */
export interface Remark {
  text: string;
  is: 'good' | 'bad' | 'maybe';
}

/** Runs in the page. What it says went wrong, or went well, and if it asks for a password. */
export function readRemarks(html: string): { remarks: Remark[]; asksPassword: boolean } {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const asksPassword = root.querySelector('input[type=password]') !== null;
  const unseen =
    'script, style, template, noscript, [hidden], [style*="display:none"], [style*="display: none"]';
  for (const one of root.querySelectorAll(unseen)) one.remove();
  const word = (words: string) => new RegExp(`(?:^|[-_])(?:${words})(?:$|[-_])`, 'i');
  const isError =
    /^(?!no[-_]?error).*(?:^|[-_])(?:errors?|invalid|failed|failure)(?:$|[-_])|^error/i;
  const [isAlert, isGood] = [word('alert'), word('success|successful|positive|saved|notice')];
  const [isRed, isInfo] = [word('danger|warning|negative'), word('info')];
  /** An "alert" that does not say more can only be taken for a bad one. */
  const kindOf = (one: Element): Remark['is'] | 'alert' | undefined => {
    const names = [one.id, ...one.classList];
    const has = (what: RegExp) => names.some((name) => what.test(name));
    const isShouted = has(isAlert) || one.getAttribute('role') === 'alert';
    if (has(isError) || (isShouted && has(isRed))) return 'bad';
    if (has(isRed)) return 'maybe';
    if (has(isInfo)) return undefined;
    return has(isGood) ? 'good' : isShouted ? 'alert' : undefined;
  };
  const all = new Map<Element, Remark['is'] | 'alert'>();
  for (const one of root.body.querySelectorAll('[role=alert], [id], [class]')) {
    const is = kindOf(one);
    if (!is) continue;
    all.set(one, is);
    one.setAttribute('data-remark', is);
  }
  const textOf = (one: Element) => (one.textContent ?? '').replace(/\s+/g, ' ').trim();
  // One that only has others in it is the place where they show up. What is in a bad one is bad.
  const places = [...all.keys()].filter((one) => {
    const copy = one.cloneNode(true) as Element;
    const inside = copy.querySelectorAll('[data-remark]');
    for (const other of inside) other.remove();
    return inside.length > 0 && !textOf(copy);
  });
  for (const place of places) {
    place.removeAttribute('data-remark');
    const inside = all.get(place) === 'bad' ? place.querySelectorAll('[data-remark]') : [];
    for (const one of inside) all.set(one, 'bad');
    all.delete(place);
  }
  const remarks = [...all].flatMap(([one, is]): Remark[] => {
    const text = textOf(one);
    // Nobody makes so many words. That is a part of the page.
    if (!text || text.length > 1000 || one.parentElement?.closest('[data-remark]')) return [];
    return [{ text, is: is === 'alert' ? 'bad' : is }];
  });
  return { remarks, asksPassword };
}
