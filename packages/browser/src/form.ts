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
  /** Where it is sent to. Without it, any form of the page will do that has these names. */
  to?: string | undefined;
  /** What someone fills in there. It can be what the page calls it, and not the site. */
  names: string[];
}

/**
 * Runs in the page. All that a browser would send for a form when nobody has changed anything in it: also what
 * nobody sees, and not what is empty in a way that is never sent. Only for a form that the page itself sends
 * there. The one that has most of these names comes first, and then the ones to write in.
 */
export function readRest({ html, url, to, names }: Wanted): Rest[] {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const base = new URL(root.querySelector('base')?.getAttribute('href') ?? '', url);
  const wholeOf = (address: string | null) => new URL(address || url, base);
  const placeOf = (address: string | null) => {
    const { host, pathname, search } = wholeOf(address);
    return host.replace(/^www\./, '') + pathname + search;
  };
  const wanted = to === undefined ? undefined : placeOf(to);
  const tidy = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
  /** The words of a label, and not those of what is in there to choose. */
  const wordsOf = (element: Element) => {
    const copy = element.cloneNode(true) as Element;
    for (const one of copy.querySelectorAll('select, textarea, script, style, datalist'))
      one.remove();
    return tidy(copy.textContent);
  };
  type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const labelsOf = (one: Control | HTMLButtonElement) => {
    const by = (one.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
    return [
      ...[...(one.labels ?? [])].map(wordsOf),
      ...by.map((id) => tidy(root.getElementById(id)?.textContent)),
      ...['aria-label', 'placeholder', 'title'].map((name) => tidy(one.getAttribute(name))),
    ].filter(Boolean);
  };
  const isSame = (one: string, other: string) => {
    const plain = (text: string) => text.replace(/^[\s*]+|[\s*:]+$/g, '').toLowerCase();
    return plain(one) === plain(other);
  };
  const fieldsOf = (form: HTMLFormElement): FormField[] => {
    const all = new Map<string, FormField>();
    for (const one of form.elements) {
      const isField =
        one instanceof HTMLInputElement ||
        one instanceof HTMLSelectElement ||
        one instanceof HTMLTextAreaElement;
      const unseen = ['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password'];
      if (!isField || !one.name || unseen.includes(one.type)) continue;
      const isBox = one.type === 'checkbox' || one.type === 'radio';
      const inside = /\[([^[\]]+)\](?:\[\])?$/.exec(one.name)?.[1];
      const labels = labelsOf(one);
      const around = tidy(one.closest('fieldset')?.querySelector('legend')?.textContent);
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
  const all = [...root.forms].flatMap((form) => {
    // A button of it can send it somewhere else than the form itself.
    const ways = [form, ...form.querySelectorAll('[formaction]')].map((one) =>
      placeOf(one.getAttribute(one === form ? 'action' : 'formaction')),
    );
    if (form.method !== 'post' || (wanted !== undefined && !ways.includes(wanted))) return [];
    const pairs = [...new FormData(form)].flatMap(([name, value]): [string, string][] =>
      typeof value === 'string' ? [[name, value]] : [],
    );
    const fields = fieldsOf(form);
    const has = names.filter(
      (name) =>
        pairs.some(([one]) => one === name) ||
        fields.some((one) =>
          [one.name, ...one.called, one.around ?? ''].some((text) => isSame(text, name)),
        ),
    ).length;
    const named = [...form.querySelectorAll('button[name], input[type=submit], input[type=image]')];
    const buttons = [...form.elements].flatMap((one) => {
      const isButton = one instanceof HTMLButtonElement || one instanceof HTMLInputElement;
      if (!isButton || one.type !== 'submit') return [];
      const text = tidy(one instanceof HTMLInputElement ? one.value : one.textContent);
      const action = one.getAttribute('formaction') ?? form.getAttribute('action');
      const [label = ''] = labelsOf(one);
      const to = wholeOf(action).href;
      return [{ name: one.name, value: one.value, text: text || label, to }];
    });
    const to = wholeOf(form.getAttribute('action')).href;
    const its = { pairs, fields, buttons, to, isInParts: form.enctype === 'multipart/form-data' };
    return [{ ...its, has, pressed: named.map((one) => one.getAttribute('name') ?? '') }];
  });
  const texts = ({ fields }: Rest) => fields.filter(({ kind }) => kind === 'text').length;
  return all.sort(
    (a, b) => b.has - a.has || texts(b) - texts(a) || b.fields.length - a.fields.length,
  );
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

/** Runs in the page. What a page says went wrong, when it shows a form again. */
export function readComplaints(html: string): string[] {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const isBad = /(?:^|[-_])(?:errors?|invalid|alert|danger|warning|negative)(?:$|[-_])|^error/i;
  const all = [...root.body.querySelectorAll('[role=alert], [id], [class]')].filter((one) => {
    const names = [one.id, ...one.classList];
    return one.getAttribute('role') === 'alert' || names.some((name) => isBad.test(name));
  });
  const unseen =
    'script, style, template, noscript, [hidden], [style*="display:none"], [style*="display: none"]';
  const texts = all
    .filter(
      (one) => !one.closest(unseen) && !all.some((other) => other !== one && other.contains(one)),
    )
    .map((one) => (one.textContent ?? '').replace(/\s+/g, ' ').trim());
  return [...new Set(texts)].filter((text) => text && text.length < 300).slice(0, 3);
}
