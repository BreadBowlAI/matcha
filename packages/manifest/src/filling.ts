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
const inQuotes = (texts: string[]) => texts.map((one) => JSON.stringify(one)).join(', ');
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
    .map((one) => `"${nameOf(one)}"${one.options.length > 1 ? ` (${optionsOf(one)})` : ''}`)
    .join(', ');

/** Each once. Some forms have the same one at the top and at the end. */
const buttonsIn = ({ buttons }: PageForm) => [
  ...new Map(buttons.map((one) => [`${one.name}=${one.value} ${one.to}`, one])).values(),
];
const textsOf = (buttons: FormButton[]) =>
  inQuotes(buttons.map(({ text, value }) => text || value));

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
  throw new NotThere(`It calls more than one thing "${name}". Say which one: ${names}.`);
}

/** What is sent for an option that someone knows by its words, or by what the site calls it. */
function optionFor(field: FormField, said: string, { isByWords, isSure }: How): string {
  const { options } = field;
  const byValue = options.find(({ value }) => value === said);
  const byText = options.filter(({ text }) => isSame(text, said));
  const byPart = options.filter(({ text }) => said.trim() && plain(text).includes(plain(said)));
  const [one] = byText.length > 0 ? byText : byPart.length === 1 ? byPart : [];
  const found = isByWords ? (one ?? byValue) : (byValue ?? one);
  if (found) return found.value;
  if (!isSure && !isByWords) return said;
  throw new NotThere(
    `"${nameOf(field)}" has no ${JSON.stringify(said)}. It has ${optionsOf(field)}.`,
  );
}

interface How {
  /** It was found by what the page calls it, so the rest is in those words too. */
  isByWords: boolean;
  isSure: boolean;
}

const ON = ['true', 'on'];
const OFF = ['false', 'off'];

function valueFor(field: FormField, value: Sent, how: How): Sent {
  const { kind, options, always } = field;
  if (kind === 'text' || (typeof value === 'object' && !Array.isArray(value))) return value;
  const texts = (Array.isArray(value) ? value : [value]).map(String);
  const [only = ''] = texts;
  if (kind === 'box' && texts.length === 1 && options.length === 1) {
    if (options.some((one) => one.value === only)) return value;
    if (ON.includes(only)) return [...always, options[0]?.value ?? ''];
    if (OFF.includes(only)) return always;
  }
  const all = texts.map((text) => optionFor(field, text, how));
  return Array.isArray(value) || kind === 'box' ? [...always, ...all] : (all[0] ?? '');
}

/**
 * What is sent when someone fills in this form of a page. The names can be what the page calls them, and the
 * options too, like for someone who sees it. What has no name there is a mistake when `isSure`. Otherwise it
 * goes along: code of the page can add something to its form, and whoever watched it knows that.
 */
export function filledForm(
  form: PageForm,
  given: Record<string, Sent>,
  isSure: boolean,
): { all: Record<string, Sent>; pressed: FormButton[] } | { problem: string } {
  const { pairs, fields, buttons } = form;
  const all: Record<string, Sent> = {};
  const pressed: FormButton[] = [];
  const names = [...pairs.map(([name]) => name), ...buttons.map(({ name }) => name)];
  try {
    for (const [name, value] of Object.entries(given)) {
      const field = fieldCalled(fields, name);
      const button = buttons.find(({ text }) => isSame(text, name));
      if (field) {
        all[field.name] = valueFor(field, value, { isSure, isByWords: field.name !== name });
      } else if (names.includes(name)) {
        all[name] = value;
        pressed.push(...buttons.filter((one) => one.name === name && one.value === value));
      } else if (button && ON.includes(String(value))) {
        pressed.push(button);
      } else if (isSure) {
        const has = fieldsIn(form) || 'nothing to fill in';
        throw new NotThere(`It has no "${name}". It has ${has}.`);
      } else all[name] = value;
    }
    return { all, pressed };
  } catch (error) {
    if (error instanceof NotThere) return { problem: error.message };
    throw error;
  }
}

/** The button that Enter would press. With more of them that do something else, only a person can say which. */
export function buttonOf(
  form: PageForm,
  [pressed]: FormButton[],
): { button?: FormButton | undefined } | { problem: string } {
  if (pressed) return { button: pressed };
  const all = buttonsIn(form);
  if (all.length < 2) return { button: all[0] };
  return {
    problem: `It has more than one button: ${textsOf(all)}. Say which one, like { …, 'Save': true }.`,
  };
}
