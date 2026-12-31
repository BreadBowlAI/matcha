import type { Field } from '@matcha/manifest';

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
