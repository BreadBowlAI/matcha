import type { Sent } from './sending.ts';

/** One thing in a form that someone can fill in, with all that the page calls it. */
export interface FormField {
  /** What the site calls it. This is sent. */
  name: string;
  called: string[];
  /** What the page calls the part of the form that it is in. It counts when nothing else has that name. */
  around?: string | undefined;
  /** "one" is for circles, where only one can be on. */
  kind: 'text' | 'pick' | 'box' | 'one';
  /** What there is to choose: what is sent for it, and what the page says. */
  options: { value: string; text: string }[];
  /** What goes along for it in any case. Many sites put a "0" in front of a box, for when it is off. */
  always: string[];
}

/** A button that sends it. Only the one that is pressed goes along. */
export interface FormButton {
  name: string;
  value: string;
  text: string;
  /** Where it sends the form to. */
  to: string;
}

export interface PageForm {
  /** All that a browser would send when nobody has changed anything. */
  pairs: [string, string][];
  fields: FormField[];
  buttons: FormButton[];
  /** Where it goes when nothing else is said by its button. */
  to: string;
  /** It can have files in it, so the site gets it in parts. */
  isInParts: boolean;
}

const plain = (text: string) =>
  text
    .replaceAll(/\s+/g, ' ')
    .replace(/^[\s*]+|[\s*:]+$/g, '')
    .toLowerCase();
const isSame = (one: string, other: string) => plain(one) === plain(other);
/** A page can call something whatever it wants, and that must not look like something that Matcha says. */
const quoted = (text: string) => JSON.stringify(text.replaceAll(/\s+/g, ' ').trim());
const inQuotes = (texts: string[]) => texts.map(quoted).join(', ');
/** More than these nobody reads. */
const MOST_OPTIONS = 12;
const optionsOf = ({ options }: FormField) => {
  const texts = options.map(({ text, value }) => text || value).filter(Boolean);
  const more = texts.length - MOST_OPTIONS;
  return `${inQuotes(texts.slice(0, MOST_OPTIONS))}${more > 0 ? ` and ${more} more` : ''}`;
};

/** What someone could have meant, in the words of the page. */
const nameOf = ({ called, around, name }: FormField) => called[0] || around || name;

/** All that there is to fill in, and to choose: "Title", "Status" ("New", "Closed"). */
const fieldsIn = ({ fields }: PageForm) =>
  fields
    .map((one) => `${quoted(nameOf(one))}${one.options.length > 1 ? ` (${optionsOf(one)})` : ''}`)
    .join(', ');

/** Each once. Some forms have the same one at the top and at the end. */
const buttonsIn = ({ buttons }: PageForm) => [
  ...new Map(buttons.map((one) => [`${one.name}=${one.value} ${one.to}`, one])).values(),
];
const textsOf = (buttons: FormButton[]) =>
  inQuotes(buttons.map(({ text, value }) => text || value));

/** Is there something with this name? For who sees the page, or knows what the site calls it. */
const isIn = ({ pairs, fields, buttons }: PageForm, name: string) =>
  pairs.some(([one]) => one === name) ||
  fields.some((one) =>
    [one.name, ...one.called, one.around ?? ''].some((text) => isSame(text, name)),
  ) ||
  buttons.some((one) => one.name === name || isSame(one.text, name));

/** What makes one form of a page another one than the next. */
const whatIs = ({ pairs, buttons, to }: PageForm) => JSON.stringify([pairs, buttons, to]);

/**
 * Which form of a page someone means who wants to fill in these, by its place in the list. The one that has most of
 * them comes first, and then the one with most to write in. `others` have all of them too, like the same form for
 * each thing in a cart, and then nobody can tell which one is meant. Without `isWhole`, no form has all of them.
 *
 * `seen` are the same forms, with all hidden in them that nobody may see. Names are only compared with those. But
 * two of them are only the same when nothing hidden is different either: that can be all that tells people apart.
 */
export function formWith(
  forms: PageForm[],
  names: string[],
  seen: PageForm[] = forms,
): { at: number; others: number; isWhole: boolean } | undefined {
  const texts = ({ fields }: PageForm) => fields.filter(({ kind }) => kind === 'text').length;
  const all = forms
    .map((form, at) => {
      const shown = seen[at] ?? form;
      return { form, at, has: names.filter((name) => isIn(shown, name)).length };
    })
    .sort(
      (a, b) =>
        b.has - a.has ||
        texts(b.form) - texts(a.form) ||
        b.form.fields.length - a.form.fields.length,
    );
  const [best] = all;
  if (!best) return undefined;
  const isWhole = best.has === names.length;
  const same = new Set(all.filter(({ has }) => has === best.has).map(({ form }) => whatIs(form)));
  return { at: best.at, others: isWhole ? same.size - 1 : 0, isWhole };
}

/** What someone has to know who wants to fill it in. One button is pressed anyway. */
export function aboutForm(form: PageForm): string {
  const buttons = buttonsIn(form);
  const which = buttons.length > 1 ? `, and one of the buttons ${textsOf(buttons)} as true` : '';
  return fieldsIn(form) + which;
}

class NotThere extends Error {}

/** The one with this name, or else the only one that the page calls that. */
function fieldCalled(fields: FormField[], name: string): FormField | undefined {
  const own = fields.find((one) => one.name === name);
  if (own) return own;
  const byName = fields.filter(({ called }) => called.some((one) => isSame(one, name)));
  const all = byName.length > 0 ? byName : fields.filter((one) => isSame(one.around ?? '', name));
  const [first] = all;
  if (all.length < 2) return first;
  const names = inQuotes(all.map((one) => one.name));
  throw new NotThere(
    `It calls more than one thing ${JSON.stringify(name)}. Say which one: ${names}.`,
  );
}

/** The place of an option that someone knows by its words, or by what the site calls it. */
function optionFor(seen: FormField, said: string, { isByWords, isSure }: How): number | undefined {
  const { options } = seen;
  const placesOf = (fits: (one: FormField['options'][number]) => unknown) =>
    options.flatMap((one, at) => (fits(one) ? [at] : []));
  const [byValue] = placesOf(({ value }) => value === said);
  const byText = placesOf(({ text }) => isSame(text, said));
  const byPart = placesOf(({ text }) => said.trim() && plain(text).includes(plain(said)));
  const [one] = byText.length > 0 ? byText : byPart.length === 1 ? byPart : [];
  const found = isByWords ? (one ?? byValue) : (byValue ?? one);
  if (found !== undefined || (!isSure && !isByWords)) return found;
  throw new NotThere(
    `${quoted(nameOf(seen))} has no ${JSON.stringify(said)}. It has ${optionsOf(seen)}.`,
  );
}

interface How {
  /** It was found by what the page calls it, so the rest is in those words too. */
  isByWords: boolean;
  isSure: boolean;
}

const ON = ['true', 'on'];
const OFF = ['false', 'off'];

function valueFor(field: FormField, seen: FormField, value: Sent, how: How): Sent {
  const { kind, options, always } = field;
  if (kind === 'text' || (typeof value === 'object' && !Array.isArray(value))) return value;
  const texts = (Array.isArray(value) ? value : [value]).map(String);
  const [only = ''] = texts;
  if (kind === 'box' && texts.length === 1 && options.length === 1) {
    if (seen.options.some((one) => one.value === only)) return value;
    if (ON.includes(only)) return [...always, options[0]?.value ?? ''];
    if (OFF.includes(only)) return always;
  }
  const all = texts.map((text) => options[optionFor(seen, text, how) ?? -1]?.value ?? text);
  return Array.isArray(value) || kind === 'box' ? [...always, ...all] : (all[0] ?? '');
}

/**
 * What is sent when someone fills in this form of a page. The names can be what the page calls them, and the
 * options too, like for someone who sees it. What has no name there is a mistake when `isSure`. Otherwise it
 * goes along: code of the page can add something to its form, and whoever watched it knows that.
 *
 * `seen` is the same form, with all hidden in it that nobody may see. Only that one is compared with what someone
 * says. Otherwise a program could find out what is hidden, one letter after the other.
 */
export function filledForm(
  form: PageForm,
  given: Record<string, Sent>,
  isSure: boolean,
  seen: PageForm = form,
): { all: Record<string, Sent>; pressed: FormButton[] } | { problem: string } {
  const { fields, buttons } = seen;
  const all: Record<string, Sent> = {};
  const pressed: FormButton[] = [];
  const names = [...seen.pairs.map(([name]) => name), ...buttons.map(({ name }) => name)];
  const press = (fits: (one: FormButton) => boolean) =>
    pressed.push(...form.buttons.filter((_, at) => fits(buttons[at] as FormButton)));
  try {
    for (const [name, value] of Object.entries(given)) {
      const its = fieldCalled(fields, name);
      const field = its && form.fields[fields.indexOf(its)];
      const button = buttons.find(({ text }) => isSame(text, name));
      if (field) {
        all[field.name] = valueFor(field, its, value, { isSure, isByWords: its.name !== name });
      } else if (names.includes(name)) {
        all[name] = value;
        press((one) => one.name === name && one.value === value);
      } else if (button && ON.includes(String(value))) {
        press((one) => one === button);
      } else if (isSure) {
        const has = fieldsIn(seen) || 'nothing to fill in';
        throw new NotThere(`It has no ${JSON.stringify(name)}. It has ${has}.`);
      } else all[name] = value;
    }
    return { all, pressed };
  } catch (error) {
    if (error instanceof NotThere) return { problem: error.message };
    throw error;
  }
}

/** Is all of this what the site calls it? Then nobody has to know what the page says. */
export function isAsSent(
  { pairs, fields, buttons }: PageForm,
  given: Record<string, Sent>,
): boolean {
  const names = [...pairs.map(([name]) => name), ...buttons.map(({ name }) => name)];
  return Object.entries(given).every(([name, value]) => {
    const field = fields.find((one) => one.name === name);
    if (!field) return names.includes(name);
    const all = [...field.always, ...field.options.map((one) => one.value)];
    return field.kind === 'text' || [value].flat().every((one) => all.includes(String(one)));
  });
}

/** The button that Enter would press. With more of them that do something else, only a person can say which. */
export function buttonOf(
  form: PageForm,
  [pressed]: FormButton[],
  seen: PageForm = form,
): { button?: FormButton | undefined } | { problem: string } {
  if (pressed) return { button: pressed };
  const all = buttonsIn(form);
  if (all.length < 2) return { button: all[0] };
  const texts = textsOf(all.map((one) => seen.buttons[form.buttons.indexOf(one)] ?? one));
  return {
    problem: `It has more than one button: ${texts}. Say which one, like { …, 'Save': true }.`,
  };
}
