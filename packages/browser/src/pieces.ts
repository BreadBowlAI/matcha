import type { Piece } from '@matcha/blanks';

export interface Asked {
  /** Ask for this address and read what the site sends, without drawing it. */
  fetch?: { address: string; timeout: number; biggest: number };
  /** Elements to point out in the answer. */
  marked?: Element[];
}

export interface Taken {
  status: number;
  url: string;
  pieces: Piece[];
  /** Where the marked elements are in `pieces`. */
  marked: number[];
}

/**
 * Turns a page into a list of its elements. It runs inside the page, so it can't use anything
 * from outside of itself. A password field is left out completely.
 */
export async function takePieces({ fetch: asked, marked = [] }: Asked): Promise<Taken> {
  let root: Document = document;
  let [url, status] = [location.href, 200];
  if (asked) {
    const signal = AbortSignal.timeout(asked.timeout);
    const how = { credentials: 'include', cache: 'no-store', signal } as const;
    const response = await fetch(asked.address, how);
    const isPage = /html/.test(response.headers.get('content-type') ?? '');
    const body = isPage ? await response.text() : '';
    if (body.length > asked.biggest) throw new Error('The answer was too big.');
    root = new DOMParser().parseFromString(body, 'text/html');
    ({ url, status } = response);
  }
  const base = root.querySelector('base')?.getAttribute('href') ?? '';
  const from = URL.canParse(base, url) ? new URL(base, url).href : url;

  const LONGEST = 300;
  /** Far more than is kept: a secret is only recognised when it is whole. */
  const LONGEST_BEFORE = 4000;
  const skipped = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OBJECT']);
  // Words in these belong to the sentence around them. Everything else starts a new one.
  const inline = new Set(
    'A ABBR B BDI BDO CITE CODE DATA DEL DFN EM FONT I INS KBD MARK Q S SAMP SMALL SPAN STRONG SUB SUP TIME U VAR'.split(
      ' ',
    ),
  );
  const isRandom = (name: string) =>
    /\d{3}|^(css|sc|jsx|emotion)-/.test(name) ||
    (/[a-z]/.test(name) && /[A-Z]/.test(name.slice(1)) && /\d/.test(name));
  /** Build tools add a random end: "Title-p0Mgh", "title__x7Qz1". What comes before it is real. */
  const withoutEnd = (name: string) =>
    name.replace(/[-_]+(?=[\w]*[\dA-Z])[A-Za-z0-9_]{5,}$/, (end) =>
      /\d/.test(end) || /[a-z][A-Z]/.test(end) ? '' : end,
    );
  const nameOf = (element: Element) => {
    const names = [...new Set([...element.classList].map(withoutEnd))]
      .filter((name) => /^[A-Za-z][\w-]*$/.test(name) && !isRandom(name))
      .slice(0, 3);
    const kinds = ['data-testid', 'itemprop', 'name', 'rel', 'role'].flatMap((kind) => {
      const value = element.getAttribute(kind) ?? '';
      return /^[A-Za-z][\w :.-]{0,40}$/.test(value) && !isRandom(value)
        ? [`[${kind}=${value}]`]
        : [];
    });
    const id =
      /^[A-Za-z][\w-]*$/.test(element.id) && !/\d/.test(element.id) ? `#${element.id}` : '';
    const tag = element.localName.replace(/[^\w-]/g, '-');
    return tag + id + names.map((name) => `.${name}`).join('') + kinds.join('');
  };
  const linkOf = (element: Element) => {
    const value = element.getAttribute('href') ?? element.getAttribute('src');
    if (!value || /^(data|javascript|blob):/i.test(value) || !URL.canParse(value, from)) return;
    return new URL(value, from).href;
  };
  const stateOf = (element: Element): 'on' | 'off' | undefined => {
    if (element instanceof HTMLInputElement && element.type === 'checkbox') {
      return element.checked ? 'on' : 'off';
    }
    const isSwitch = /^(switch|checkbox|menuitemcheckbox)$/.test(
      element.getAttribute('role') ?? '',
    );
    const said =
      (isSwitch && element.getAttribute('aria-checked')) || element.getAttribute('aria-pressed');
    return said === 'true' ? 'on' : said === 'false' ? 'off' : undefined;
  };
  /** Round buttons and the like: a group where one is picked. */
  const isRound = (element: Element | null): element is HTMLInputElement =>
    element instanceof HTMLInputElement && element.type === 'radio';
  const isChoice = (element: Element) =>
    isRound(element) || /^(radio|menuitemradio)$/.test(element.getAttribute('role') ?? '');
  const groupOf = (element: Element): unknown =>
    isRound(element)
      ? `${[...root.forms].indexOf(element.form as HTMLFormElement)} ${element.name}`
      : (element.closest('[role=radiogroup], [role=menu]') ?? element.parentElement);
  const groups = new Map<unknown, { at: number; picked: string | undefined }[]>();
  /** What is filled in. */
  const filledIn = (element: Element): string | undefined => {
    if (element instanceof HTMLTextAreaElement) return element.value;
    if (element instanceof HTMLSelectElement) return element.selectedOptions[0]?.text;
    if (!(element instanceof HTMLInputElement)) return undefined;
    return /^(radio|checkbox|hidden|file|submit|button|image|reset)$/.test(element.type)
      ? undefined
      : element.value;
  };

  const pieces: Piece[] = [];
  const places = new Map<Element, number>();
  const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
  let before = '';
  /** Gives back all the text inside, or undefined when it is too long to be a value. */
  const walk = (
    element: Element,
    around: number,
    nth: number,
    inChoice = false,
  ): string | undefined => {
    const at = pieces.length;
    const piece: Piece = { name: nameOf(element), in: around, nth };
    pieces.push(piece);
    places.set(element, at);
    if (before) piece.before = before.slice(-LONGEST_BEFORE);
    const link = linkOf(element);
    if (link) piece.link = link;
    const state = stateOf(element);
    if (state) piece.state = state;
    const button = element instanceof HTMLLabelElement ? element.control : null;
    const isPart = inChoice || isChoice(element) || isRound(button);
    if (isPart) piece.choice = true;
    const filled = filledIn(element);
    if (filled !== undefined || /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName)) {
      if (filled && filled.length <= LONGEST) piece.filled = tidy(filled);
      return '';
    }
    let all: string | undefined = '';
    const counts = new Map<string, number>();
    for (const child of (element.shadowRoot ?? element).childNodes) {
      let text: string | undefined = '';
      if (child.nodeType === 3) {
        text = (child as Text).data;
        const said = tidy(text);
        if (said) before = said;
      } else if (child instanceof Element) {
        const isSecret = child instanceof HTMLInputElement && child.type === 'password';
        if (skipped.has(child.tagName.toUpperCase()) || isSecret) continue;
        const count = (counts.get(child.localName) ?? 0) + 1;
        counts.set(child.localName, count);
        text = walk(child, at, count, isPart);
        if (text !== undefined && !inline.has(child.tagName)) text = ` ${text} `;
      }
      if (text === undefined || (all !== undefined && all.length + text.length > LONGEST * 4)) {
        all = undefined;
      } else if (all !== undefined) all += text;
    }
    const text = all === undefined ? undefined : tidy(all);
    if (text && text.length <= LONGEST) piece.text = text;
    return all;
  };
  if (root.body) walk(root.body, -1, 1);

  for (const [element, at] of places) {
    if (!isChoice(element)) continue;
    const isPicked = isRound(element)
      ? element.checked
      : element.getAttribute('aria-checked') === 'true';
    const said = isRound(element) ? (element.labels?.[0]?.textContent ?? element.value) : '';
    const text = tidy(said || pieces[at]?.text || element.getAttribute('aria-label') || '');
    const group = groupOf(element);
    const one = { at, picked: isPicked && text.length <= LONGEST ? text : undefined };
    groups.set(group, [...(groups.get(group) ?? []), one]);
  }
  /** The smallest box around all of them. */
  const boxOf = ([first, ...others]: { at: number }[]) => {
    let box = first?.at ?? 0;
    const holds = (at: number) => {
      let up = at;
      while (up > box) up = pieces[up]?.in ?? -1;
      return up === box;
    };
    while (box > 0 && !others.every(({ at }) => holds(at))) box = pieces[box]?.in ?? 0;
    return box;
  };
  const boxes = [...groups.values()].map((choices) => ({ choices, box: boxOf(choices) }));
  for (const { choices, box } of boxes) {
    const picked = choices.find((one) => one.picked)?.picked;
    // Two groups in one box? Then the first choice speaks for each.
    const isShared = boxes.filter((one) => one.box === box).length > 1;
    const holder = pieces[isShared ? (choices[0]?.at ?? box) : box];
    if (picked && holder) holder.filled = picked;
  }
  return { status, url, pieces, marked: marked.map((element) => places.get(element) ?? -1) };
}
