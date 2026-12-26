/// <reference lib="dom" />
// Some functions in this file run inside the page.
import { type Extra, hide, isRef, pickFrom, type ToHide } from '@matcha/core';
import { MatchaError } from '@matcha/protocol';
import type { ElementHandle, Frame, JSHandle, Page } from 'playwright-core';
import { ACT_MS } from './hands.ts';
import { FRAME_MS, framesOf, soon } from './loading.ts';
import type { Tab } from './tab.ts';

/** How long a page may take to ask for a file after its button is pressed. */
const CHOOSER_MS = 3_000;
const MOST_NAMED = 8;

/**
 * The fields for files that can be seen. An outline has only a button for each, but a person also
 * sees what was chosen there.
 */
export async function shownFields(page: Page): Promise<Extra[]> {
  const found = framesOf(page).map((frame) => {
    const fields = frame.evaluate((): Extra[] =>
      [...document.querySelectorAll<HTMLInputElement>('input[type=file]')]
        .filter((field) => field.checkVisibility({ visibilityProperty: true }))
        .map((field) => {
          const others = (field.getAttribute('aria-labelledby') ?? '').split(/\s+/);
          const text = (all: (Element | null)[]) => all.map((one) => one?.textContent).join(' ');
          const name =
            text(others.map((id) => document.getElementById(id))).trim() ||
            field.ariaLabel?.trim() ||
            text([...(field.labels ?? [])]).trim();
          const what = field.webkitdirectory ? 'a folder' : field.multiple ? 'files' : 'a file';
          return {
            // What Playwright calls the ones without a name.
            name: name || 'Choose File',
            mark: `takes ${what}`,
            text: [...(field.files ?? [])].map((file) => file.name).join(', '),
          };
        }),
    );
    return soon(
      fields.catch(() => []),
      FRAME_MS,
      [],
    );
  });
  return (await Promise.all(found)).flat();
}

interface Ways {
  press: (ref: string) => Promise<void>;
  toHide: () => Promise<ToHide[]>;
}

/**
 * Where these files go. Many sites hide the real field and show a button of their own, so what an
 * agent sees and points at can be a field, a label, a box around it, or something to press.
 */
export async function fieldFor(
  tab: Tab,
  place: string,
  files: string[],
  { press, toHide }: Ways,
): Promise<ElementHandle<HTMLInputElement>> {
  const field = isRef(place)
    ? ((await fieldAt(tab, place)) ?? (await askedBy(tab, place, press)))
    : await fieldCalled(tab, place, { press, toHide });
  await check(tab, field, files);
  return field;
}

async function fieldCalled(tab: Tab, name: string, { press, toHide }: Ways) {
  const found = (
    await Promise.all(framesOf(tab.page).map((frame) => soon(fieldsIn(frame), FRAME_MS, [])))
  ).flat();
  // Hide first. Otherwise a name that fits would tell what a secret is.
  const hidden = hide(
    found.map(({ names }) => names),
    await toHide(),
  ).value.map((names) => names.map(tab.quiet));
  const fits = pickFrom(hidden.flat(), name);
  const at = hidden.flatMap((names, index) => (fits && names.includes(fits) ? [index] : []));
  const [only, another] = at.map((index) => found[index]?.field);
  if (another) {
    throw new MatchaError(
      'BAD_INPUT',
      `${at.length} places for files are called "${name}". Use the ref of what you would press for the right one.`,
      { next: `look ${tab.id}` },
    );
  }
  if (only) return only;
  const thing = await tab.find(name, 'click', 0);
  if ('ref' in thing) {
    return (await fieldAt(tab, thing.ref)) ?? (await askedBy(tab, thing.ref, press));
  }
  const places = [...new Set(hidden.flatMap(([first]) => first ?? []))].slice(0, MOST_NAMED);
  const listed = places.map((one) => JSON.stringify(one)).join(', ');
  const which = listed ? `These take files: ${listed}.` : 'No field here says that it takes files.';
  throw new MatchaError(
    'NOT_FOUND',
    `Nothing for files is called "${name}". ${which} You can also use the ref of what you would press to choose one.`,
    { next: `look ${tab.id} --actions` },
  );
}

/** All the fields for files in a page, also the ones that nobody can see, and what each is called. */
async function fieldsIn(frame: Frame) {
  const fields = await frame.$$('input[type=file]').catch(() => []);
  return Promise.all(
    fields.map(async (one) => {
      const field = one as ElementHandle<HTMLInputElement>;
      return { field, names: await field.evaluate(namesOf).catch(() => []) };
    }),
  );
}

/** Runs inside the page. */
function namesOf(field: HTMLInputElement): string[] {
  const others = (field.getAttribute('aria-labelledby') ?? '').split(/\s+/);
  return [
    ...others.map((id) => document.getElementById(id)?.textContent),
    field.ariaLabel,
    ...[...(field.labels ?? [])].map((label) => label.textContent),
    field.title,
    field.name,
  ]
    .map((name) => (name ?? '').replaceAll(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** The field that this is, or that this is for, or the only one inside it. */
async function fieldAt(tab: Tab, ref: string) {
  const found: JSHandle<HTMLInputElement | null> = await (await tab.thing(ref)).evaluateHandle(
    (element) => {
      const isIt = (one: unknown): one is HTMLInputElement =>
        one instanceof HTMLInputElement && one.type === 'file';
      if (isIt(element)) return element;
      const labelled = element.closest('label')?.control;
      if (isIt(labelled)) return labelled;
      const inside = [...element.querySelectorAll('input')].filter(isIt);
      return inside.length === 1 ? (inside[0] ?? null) : null;
    },
    undefined,
    { timeout: ACT_MS },
  );
  return (found.asElement() as ElementHandle<HTMLInputElement> | null) ?? undefined;
}

/** Presses this, and says for which field the page asks for a file then. */
async function askedBy(tab: Tab, ref: string, press: Ways['press']) {
  const leads = await (await tab.thing(ref)).evaluate((element) => {
    const to = element.closest('a[href]')?.getAttribute('href') ?? '';
    return !/^(#|javascript:|$)/i.test(to.trim());
  });
  if (leads) {
    throw new MatchaError('BAD_INPUT', `${ref} is a link to a page, and not a place for files.`);
  }
  const asked = tab.page.waitForEvent('filechooser', { timeout: ACT_MS + CHOOSER_MS }).then(
    (chooser) => chooser.element() as ElementHandle<HTMLInputElement>,
    () => undefined,
  );
  await press(ref);
  const field = await soon(asked, CHOOSER_MS, undefined);
  if (field) return field;
  throw new MatchaError(
    'BAD_INPUT',
    `${ref} was pressed, but it did not ask for a file. Look at what it did.`,
    { next: `look ${tab.id}` },
  );
}

/** Some of what would go wrong here would do so without a word. */
async function check(tab: Tab, field: ElementHandle<HTMLInputElement>, files: string[]) {
  const { multiple, accept, folder } = await field.evaluate((one) => ({
    multiple: one.multiple,
    accept: one.accept,
    folder: one.webkitdirectory,
  }));
  if (folder) {
    throw new MatchaError('NOT_SUPPORTED', 'That takes a whole folder. Matcha gives only files.');
  }
  if (files.length > 1 && !multiple) {
    throw new MatchaError('BAD_INPUT', 'That takes only one file.');
  }
  const kinds = accept
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  const isKind = (file: string) => kinds.some((kind) => file.toLowerCase().endsWith(kind));
  const wrong = files.filter((file) => !isKind(file));
  // Others are like "image/*", and what those take can't be told from a name.
  if (kinds.length > 0 && kinds.every((kind) => kind.startsWith('.')) && wrong.length > 0) {
    tab.notices.push(`The page asks for ${kinds.join(', ')}, and ${wrong.join(', ')} is not.`);
  }
}
