import type { ElementHandle, Locator, Page } from 'playwright-core';

/** Something that lies over the thing to press, so a click would not reach it. */
export interface Cover {
  /** Everything it says. Hide first, and then cut it. */
  says: string;
  /** What can be pressed in it. */
  buttons: string[];
  /** The button that says no to cookies, when this asks about cookies and there is just one. */
  no?: ElementHandle | undefined;
  /** Like a calendar or a list under a field, and not like a dialog. */
  isSmall: boolean;
}

const COOKIES = /cookie|consent|gdpr|tracking|personal data/i;
/** "No" to cookies, in the languages of most sites that must ask. Never a "yes", also not a small one. */
const NO =
  /^(no\b|reject|refuse|decline|deny|disagree|(i )?do(n.t| not) (accept|agree|consent|allow))|without (accepting|agreeing|consent)|^((accept|allow|use) )?(only )?(strictly )?(necessary|essential|required)( cookies)?( only)?$|^only (necessary|essential|required)|ablehnen|refuser|sans accepter|rechazar|rifiuta|senza accettare|weigeren|afwijzen|recusar|rejeitar|odrzu|avvisa|afvis|hylkää|拒否|拒绝|거부/i;
const PRESSABLE = 'button, [role=button], a, input[type=button], input[type=submit]';
/** What closes most boxes. In a calendar these come after all the days. */
const CLOSES = /^(done|close|ok|cancel|dismiss|skip|not now|no\b.*|got it|×|✕)$/i;
/** Boxes that have to be closed before anything else can be used. */
const MODAL = 'dialog:modal, [aria-modal=true]';
const MOST_BUTTONS = 8;
const LONGEST = 60;
/** Of the window. */
const SMALL = 0.3;

/** What lies over this, if anything. An answer costs a few milliseconds. */
export async function coverOf(thing: Locator): Promise<Cover | undefined> {
  const found = await thing.evaluateHandle(boxOver, undefined, { timeout: 1000 });
  const box = found.asElement() as ElementHandle<Element> | null;
  if (!box) {
    await found.dispose();
    return undefined;
  }
  const inside = [...(await box.$$('iframe')), box].map((one) => one.contentFrame());
  const frames = (await Promise.all(inside)).filter((frame) => frame !== null);
  const parts = [box, ...frames];
  const texts = await Promise.all(
    parts.map((part) =>
      ('innerText' in part && part !== box ? part.innerText('body') : box.innerText()).catch(
        () => '',
      ),
    ),
  );
  const says = texts.join(' ').replaceAll(/\s+/g, ' ').trim();
  const all = (await Promise.all(parts.map((part) => part.$$(PRESSABLE)))).flat();
  const named = await Promise.all(
    all.map(async (button) => ({ button, name: await button.evaluate(nameOf).catch(() => '') })),
  );
  const buttons = named.filter(({ name }) => name !== '' && name.length <= LONGEST);
  const names = [...new Set(buttons.map(({ name }) => name))];
  const closing = names.filter((name) => CLOSES.test(name));
  const saysNo = COOKIES.test(says) ? buttons.filter(({ name }) => NO.test(name)) : [];
  return {
    says,
    buttons: [...new Set([...closing, ...names])].slice(0, MOST_BUTTONS),
    no: saysNo.length === 1 ? saysNo[0]?.button : undefined,
    isSmall: await box.evaluate(isSmallBox, SMALL),
  };
}

/** Runs inside the page. */
function isSmallBox(box: Element, small: number): boolean {
  const { width, height } = box.getBoundingClientRect();
  const isDialog = box.closest('dialog, [role=dialog], [role=alertdialog], [aria-modal=true]');
  return !isDialog && (width * height) / (innerWidth * innerHeight) < small;
}

/**
 * Which of these boxes has to be closed before anything else on the page can be used. Not one that
 * asks about cookies: Matcha closes that when it is in the way.
 */
export async function openBox(page: Page, boxes: string[]): Promise<string | undefined> {
  const isOpen = await Promise.all(
    boxes.map((ref) =>
      page
        .locator(`aria-ref=${ref}`)
        .evaluate(isInFront, MODAL, { timeout: 1000 })
        .catch(() => false),
    ),
  );
  return boxes.filter((_, at) => isOpen[at]).at(-1);
}

/** Runs inside the page. */
function isInFront(box: Element, modal: string): boolean {
  if (!box.checkVisibility() || /cookie/i.test(box.textContent ?? '')) return false;
  if (box.closest(modal)) return true;
  // Others switch off everything next to it, up to a message in a corner.
  const all = [...document.querySelectorAll('a[href], button, input, select, textarea')];
  const others = all.filter((one) => !box.contains(one) && one.checkVisibility());
  const on = others.filter((one) => !one.closest('[inert], [aria-hidden=true]'));
  return others.length > 0 && on.length <= others.length / 10;
}

/**
 * Which of these an open box keeps people from. Pages often use the same words in it again, like
 * "Delete", and nobody means the one behind it then.
 */
export async function behindBox(page: Page, things: Locator[]): Promise<boolean[]> {
  const isOpen = await page
    .evaluate((modal) => document.querySelector(`[inert], ${modal}`) !== null, MODAL)
    .catch(() => false);
  if (!isOpen) return things.map(() => false);
  return Promise.all(
    things.map((thing) => thing.evaluate(isBehind, MODAL, { timeout: 1000 }).catch(() => false)),
  );
}

/** Runs inside the page. */
function isBehind(element: Element, modal: string): boolean {
  const upFrom = (one: Element | null) => {
    const all: Element[] = [];
    for (let up = one; up; ) {
      all.push(up);
      const root = up.getRootNode();
      up = up.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    return all;
  };
  const mine = upFrom(element);
  if (mine.some((one) => one.hasAttribute('inert'))) return true;
  const top = [...document.querySelectorAll(modal)].filter((one) => one.checkVisibility()).at(-1);
  if (!top || mine.includes(top)) return false;
  // Lists and calendars that belong to the box are often next to it, and over everything.
  const { left, top: y, width, height } = element.getBoundingClientRect();
  const over = document.elementFromPoint(left + width / 2, y + height / 2);
  return !over || !mine.includes(over);
}

/**
 * Presses next to everything, without a click. That is how people close a calendar or a list that
 * is still open under the field before.
 */
export const pressBeside = (thing: Locator) =>
  thing.evaluate(
    () => {
      (document.activeElement as HTMLElement | null)?.blur();
      const how = { bubbles: true, composed: true, view: window };
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
        const Kind = type.startsWith('pointer') ? PointerEvent : MouseEvent;
        document.body.dispatchEvent(new Kind(type, how));
      }
    },
    undefined,
    { timeout: 1000 },
  );

/** Runs inside the page. The biggest box over the middle of this element that it is not in itself. */
function boxOver(element: Element): Element | null {
  const onTop = () => {
    // A link can be on two lines, and then the middle of both is not on the link.
    const rects = [...element.getClientRects()].filter((one) => one.width * one.height > 1);
    const { left, top, width, height } = rects[0] ?? element.getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    let over = document.elementFromPoint(x, y);
    while (over?.shadowRoot) {
      const inner = over.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === over) break;
      over = inner;
    }
    return over;
  };
  const parentOf = (one: Element): Element | null =>
    one.parentElement ??
    (one.getRootNode() instanceof ShadowRoot ? (one.getRootNode() as ShadowRoot).host : null);
  const upFrom = (one: Element | null) => {
    const all: Element[] = [];
    for (let up = one; up; up = parentOf(up)) all.push(up);
    return all;
  };
  const mine = upFrom(element);
  const find = () => {
    const over = onTop();
    const others = upFrom(over);
    if (!over || mine.includes(over) || others.includes(element)) return null;
    // Pressing its own label is as good as pressing the thing.
    if (others.some((one) => one instanceof HTMLLabelElement && one.control === element))
      return null;
    return others.filter((one) => !mine.includes(one)).at(-1) ?? null;
  };
  // A box can switch off everything around it. Then it does not have to lie over it.
  if (mine.some((one) => one.hasAttribute('inert'))) {
    const boxes = 'dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]';
    const isOn = (one: Element) => one.checkVisibility() && !one.closest('[inert]');
    return [...document.querySelectorAll(boxes)].filter(isOn).at(-1) ?? null;
  }
  // Out of view there is nothing on top, and a bar that sticks to the top is only in the way there.
  const { top, bottom } = element.getBoundingClientRect();
  if (top >= 0 && bottom <= innerHeight && !find()) return null;
  element.scrollIntoView({ block: 'center', behavior: 'instant' });
  return find();
}

/** Runs inside the page. Links that go somewhere are not buttons. */
function nameOf(element: Element): string {
  if (element.getClientRects().length === 0 || getComputedStyle(element).visibility === 'hidden')
    return '';
  const to = element instanceof HTMLAnchorElement ? (element.getAttribute('href') ?? '') : '';
  if (to !== '' && !/^(#|javascript:)/i.test(to)) return '';
  const said =
    element.textContent?.trim() ||
    element.getAttribute('aria-label') ||
    (element as HTMLInputElement).value ||
    '';
  return said.replaceAll(/\s+/g, ' ').trim();
}
