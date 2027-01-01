import { type CDPSession, type Frame, type Page, selectors } from 'playwright-core';
import { FRAME_MS, soon } from './loading.ts';

/**
 * Pages should say what each thing on them is, but many don't: a word that opens a menu is only a word
 * with a color, a heart to press is only a picture, and where people write is only a box. People see that. So before a page is read, this
 * finds out what else can be pressed, and tells it to whoever reads the page, in the words that the page
 * should have used: role and aria-label. Only the reader hears it. The page itself stays as it is, and
 * can't notice anything.
 */
export async function sayUnsaid(page: Page): Promise<void> {
  const frames = page.frames().filter((frame) => frame.url() !== '');
  await soon(
    Promise.all(
      frames.map(async (frame) => {
        const heard = await listening(page, frame).catch(() => '');
        await frame.locator(`${NAME}=${heard || '0:'}`).count();
      }),
    ).catch(() => {}),
    FRAME_MS,
    undefined,
  );
}

const NAME = 'matcha-unsaid';
await selectors.register(NAME, reader, { contentScript: true });

const lines = new WeakMap<Page, Promise<CDPSession>>();

/** Which things do something when they are pressed: how many things there are, and the number of each. */
async function listening(page: Page, frame: Frame): Promise<string> {
  if (frame !== page.mainFrame()) return frame.evaluate(whoListens);
  const line = lines.get(page) ?? page.context().newCDPSession(page);
  lines.set(page, line);
  // Only Chromium's own console can ask what a thing listens to. Pages can't tell that someone asked.
  const { result } = await (await line).send('Runtime.evaluate', {
    expression: `(${whoListens})()`,
    includeCommandLineAPI: true,
    returnByValue: true,
  });
  return String(result.value ?? '');
}

declare const getEventListeners: ((one: Element) => Record<string, unknown[]>) | undefined;

/** Runs inside the page, where its own code is. */
function whoListens(): string {
  const kinds = ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup'];
  const ask = typeof getEventListeners === 'function' ? getEventListeners : undefined;
  /** React and a few others listen in one place for all, and write down on each thing what it does. */
  const isNoted = (one: Element) => {
    for (const key in one) {
      if (key === '__click' || key === '$$click') return true;
      if (!key.startsWith('__reactProps$') && !key.startsWith('__reactEventHandlers$')) continue;
      const does = (one as unknown as Record<string, Record<string, unknown> | undefined>)[key];
      return Boolean(does?.onClick || does?.onMouseDown || does?.onPointerDown);
    }
    return false;
  };
  const heard: number[] = [];
  let count = 0;
  const visit = (root: Document | ShadowRoot) => {
    for (const one of root.querySelectorAll('*')) {
      const listens = ask?.(one);
      if ((listens && kinds.some((kind) => listens[kind])) || isNoted(one)) heard.push(count);
      count++;
      if (one.shadowRoot) visit(one.shadowRoot);
    }
  };
  visit(document);
  return `${count}:${heard.join(',')}`;
}

/** Runs next to the page, where only Playwright's reader is. The page can't see what happens there. */
function reader() {
  /** What people would call a button, or a part of one. */
  const CONTROLS =
    'a[href], button, input, select, textarea, label, summary, option, [contenteditable]:not([contenteditable=false]), [role=button], [role=link], [role=checkbox], [role=switch], [role=radio], [role=tab], [role=option], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=combobox], [role=textbox], [role=searchbox], [role=slider], [role=spinbutton], [role=treeitem]';
  /** What opens something. Pages call it many things, also "menu" while the menu is not there yet. */
  const OPENS = '[aria-expanded="false"], [aria-haspopup]:not([aria-haspopup="false"])';
  /** Where people write, in an editor that the page made itself. Many call it a document, or nothing. */
  const WRITES = '[contenteditable]:not([contenteditable=false], td, th)';
  const VAGUE = new Set(
    'application article document generic group heading none paragraph presentation region'.split(
      ' ',
    ),
  );
  /** These say nothing about themselves. A cell or a heading does, and a table needs its cells. */
  const PLAIN = new Set('A B DIV EM FONT I IMG LI P S SMALL SPAN STRONG U SVG'.split(' '));
  /** Letters. What says more than this is no button, but a text. */
  const LONGEST = 80;
  /** Pixels. A picture without words is an icon, up to this. */
  const [SMALLEST, BIGGEST] = [4, 120];
  /** Many pages have thousands of things, and each look at one takes a moment. */
  const MOST = 5_000;

  /** Like "active", "btn--selected" and "Tab_selected__x1y2z", but not "not-active" or "active:bg-red". */
  const PICKED =
    /(?:^|\s)(?!(?:not|non|no|un)[-_])(?:[\w-]*(?:--|__|[-_]))?(?:selected|active|checked|pressed|picked|chosen)(?:__\w{4,8})?(?=\s|$)/i;

  const given = Element.prototype.getAttribute;
  let buttons = new WeakSet<Element>();
  let fields = new WeakSet<Element>();
  /** Those that say that they are something else, which they are not yet. */
  let opening = new WeakSet<Element>();
  let names = new WeakMap<Element, string>();
  /** What Playwright asks each thing about itself. This knows more than the thing says. */
  function answer(this: Element, name: string): string | null {
    if (name === 'role' && opening.has(this)) return 'button';
    if (name === 'role' && fields.has(this)) return 'textbox';
    const said = given.call(this, name);
    if (said) return said;
    if (name === 'role' && buttons.has(this)) return 'button';
    // Playwright only asks this about buttons. Many show with a color that one of them is picked.
    if (name === 'aria-pressed')
      return PICKED.test(given.call(this, 'class') ?? '') ? 'true' : said;
    return (name === 'aria-label' && names.get(this)) || said;
  }

  const wordsOf = (one: Element) => {
    // biome-ignore lint/performance/useDomNodeTextContent: Only what people see.
    const { innerText = one.textContent ?? '' } = one as HTMLElement;
    return innerText.trim();
  };
  const isDrawn = (one: Element) => {
    const [own, before, after] = [undefined, '::before', '::after'].map((part) =>
      getComputedStyle(one, part),
    );
    const isThere = (part?: CSSStyleDeclaration) =>
      part !== undefined && !['none', 'normal', '""', ''].includes(part.content);
    return (
      one.matches('svg, img') ||
      one.querySelector('svg, img, canvas') !== null ||
      own?.backgroundImage !== 'none' ||
      own.maskImage !== 'none' ||
      [own, before, after].some(isThere)
    );
  };

  const SIZES =
    /^(?:icons?|svg|img|image|btn|button|solid|regular|light|thin|duotone|outlined?|filled?|rounded|sharp|xs|sm|md|lg|xl|\d*x?l?|fw|px|w|h|v)$/;
  /** "FavoriteBorderIcon", "fa-heart" and "arrow_left.svg" are what the makers of a page call a picture. */
  const spoken = (name: string | null | undefined): string => {
    const words = (name ?? '')
      .replace(/([a-z])(?=[A-Z])/g, '$1 ')
      .toLowerCase()
      .split(/[^a-z\d]+/)
      .filter((word) => /[a-z]/.test(word) && !SIZES.test(word));
    const isPlain =
      words.length > 0 && words.length < 5 && words.every((word) => /^[a-z]+$/.test(word));
    const text = words.join(' ');
    return isPlain && text.length > 1 && text.length <= 30 ? text : '';
  };
  const FAMILY =
    /^(?:icons?|fa|bi|mdi|ri|ti|ph|la|pi|ico|oi|octicon|lucide|feather|tabler|glyphicon|codicon|heroicons?)-+(?:icons?-+)?([a-z][a-z\d-]*)$/i;
  const iconIn = (one: Element): string => {
    const drawn = [one, ...one.querySelectorAll('svg, use, img, i, span')].slice(0, 8);
    // Those in a menu that is not open are of something else.
    const parts = one.matches(OPENS) ? drawn.filter((part) => part.checkVisibility()) : drawn;
    for (const part of parts) {
      const file =
        part.tagName === 'IMG'
          ? /([^/]+?)(?:[-.][\da-f]{6,})?\.\w+(?:[?#].*)?$/.exec(given.call(part, 'src') ?? '')?.[1]
          : undefined;
      const drawing = /#(.+)$/.exec(
        given.call(part, 'href') ?? given.call(part, 'xlink:href') ?? '',
      )?.[1];
      const test = given.call(part, 'data-testid');
      const said =
        spoken(part.querySelector(':scope > title')?.textContent) ||
        spoken(given.call(part, 'data-icon') ?? given.call(part, 'data-lucide')) ||
        spoken(part.tagName.toLowerCase() === 'use' ? drawing : undefined) ||
        spoken(/icon$/i.test(test ?? '') ? test : undefined) ||
        [...part.classList].map((name) => spoken(FAMILY.exec(name)?.[1])).find(Boolean) ||
        spoken(file);
      if (said) return said;
    }
    // A name of its own, and not one of the many that only say how it looks.
    const [own, ...more] = one.classList;
    return spoken(given.call(one, 'id')) || (more.length === 0 ? spoken(own) : '');
  };

  const everything = (root: Document | ShadowRoot): Element[] =>
    [...root.querySelectorAll('*')].flatMap((one) =>
      one.shadowRoot ? [one, ...everything(one.shadowRoot)] : [one],
    );

  /** Says nothing about what it is. The words in a menu that is not open are no help to anyone yet. */
  const isSilent = (one: Element, opens: boolean) => {
    if (['aria-label', 'aria-labelledby', 'title'].some((name) => given.call(one, name)))
      return false;
    const hasWords = (text: string | null) => /[\p{L}\p{N}]/u.test(text ?? '');
    if (hasWords(one.textContent) && !(opens && !hasWords(wordsOf(one)))) return false;
    const named = one.querySelectorAll('img[alt]:not([alt=""]), [aria-label], [title]');
    return ![...named].some((part) => !opens || part.checkVisibility());
  };
  const isIcon = (one: Element) => {
    const { width, height } = one.getBoundingClientRect();
    const isSmall = width <= BIGGEST && height <= BIGGEST;
    const isSeen = width >= SMALLEST && height >= SMALLEST && isSmall;
    return isSeen && one.checkVisibility({ visibilityProperty: true }) && isDrawn(one);
  };
  /** The words that an empty editor shows: on itself, or on the empty line in it. */
  const nameByHint = (one: Element) => {
    if (['aria-label', 'aria-labelledby', 'title'].some((name) => given.call(one, name))) return;
    const HINTS = ['data-placeholder', 'aria-placeholder', 'placeholder'];
    const said = [one, ...one.querySelectorAll('[data-placeholder]')].flatMap((part) =>
      HINTS.map((name) => given.call(part, name)),
    );
    const hint = said.find(Boolean);
    if (hint) names.set(one, hint);
  };
  const nameByIcon = (one: Element) => {
    const icon = iconIn(one);
    if (icon) names.set(one, icon);
  };

  const find = (told: string) => {
    const [count, heard = ''] = told.split(':');
    const all = everything(document);
    // The page changed since it was asked. Then nobody knows any more which number is which.
    const listens = new Set(
      Number(count) === all.length && heard ? heard.split(',').map((at) => all[Number(at)]) : [],
    );
    buttons = new WeakSet();
    fields = new WeakSet();
    opening = new WeakSet();
    names = new WeakMap();
    const found: Element[] = [];
    for (const one of all) {
      if (found.length > MOST) break;
      const isPicture = one.childElementCount === 0 && one.childNodes.length === 0;
      const opens = one.matches(OPENS);
      if (one.matches('a[href], button, [role=button], [role=link], [role=tab], [role=menuitem]')) {
        if (isSilent(one, opens)) nameByIcon(one);
        continue;
      }
      if (one.matches(WRITES) && VAGUE.has(given.call(one, 'role') || 'none')) {
        if (one.parentElement?.isContentEditable) continue;
        fields.add(one);
        nameByHint(one);
        continue;
      }
      if (opens && !one.matches(CONTROLS) && isSilent(one, opens) && isIcon(one)) {
        opening.add(one);
        nameByIcon(one);
        continue;
      }
      if (!PLAIN.has(one.tagName.toUpperCase()) || one.hasAttribute('role')) continue;
      if (!listens.has(one)) {
        // What has more in it is on the page as it is, with the sign that the mouse shows there.
        const isWord = one.childElementCount === 0 && one.childNodes.length === 1;
        if (!isWord && !isPicture) continue;
        if (getComputedStyle(one).cursor !== 'pointer') continue;
        const parent = one.parentElement;
        if (parent && getComputedStyle(parent).cursor === 'pointer') continue;
      }
      if (one.closest(CONTROLS) || one.querySelector(CONTROLS)) continue;
      if (!one.checkVisibility({ visibilityProperty: true })) continue;
      const { width, height } = one.getBoundingClientRect();
      if (width < SMALLEST || height < SMALLEST) continue;
      const words = wordsOf(one);
      if (words.length > LONGEST) continue;
      if (/[\p{L}\p{N}]/u.test(words)) found.push(one);
      else if (width <= BIGGEST && height <= BIGGEST && (words !== '' || isDrawn(one))) {
        found.push(one);
        const icon = given.call(one, 'title') || given.call(one, 'alt') ? '' : iconIn(one);
        if (icon) names.set(one, icon);
      }
    }
    // Of two that are in each other, the smaller one is what people press.
    const outer = new Set<Element>();
    for (const one of found) {
      for (let up = one.parentElement; up && !outer.has(up); up = up.parentElement) outer.add(up);
    }
    for (const one of found) if (!outer.has(one)) buttons.add(one);
  };

  return {
    query: () => null,
    queryAll(_root: Node, told: string): Element[] {
      if (Element.prototype.getAttribute === given) Element.prototype.getAttribute = answer;
      find(told);
      return [];
    },
  };
}
