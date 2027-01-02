import type { Wanted } from '@matcha/manifest';

/**
 * An element of a page as data: what is written on it, and what is inside of it, by selector. "@called" is
 * what the page calls it, and "@in" is where the link around it leads. "@told" has the ways to what a page
 * says by its name, like "License: MIT", and all that those ways lead through. For "2 Closed", "@number" is
 * the 2, and "@words" is the rest. "@data" is where a page says that all of this is as data.
 */
export type Written = { [name: string]: string | Written[] };

interface Asked {
  html: string;
  /** Where it is from, for what its links lead to. */
  url: string;
  /** Without this it finds out by itself what there could be to know. */
  wanted?: Wanted | undefined;
  /** Then all that says one of these has to be there too, wherever it is. */
  texts?: string[] | undefined;
  /** What stands in some elements, and what has to be there in its place. */
  hidden?: Swap[] | undefined;
}
type Swap = { name: string; value: string; shown: string };

/** What stands in the elements of a page, like the value of a field. Each only once. It runs in there, like the next one. */
export function readAttributes(html: string): [name: string, value: string][] {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const all = new Map<string, [string, string]>();
  for (const { attributes } of root.querySelectorAll('*')) {
    for (const { name, value } of attributes) {
      if (value && name !== 'class' && name !== 'style') all.set(`${name}=${value}`, [name, value]);
    }
  }
  return [...all.values()];
}

/**
 * Makes data of a page that has none, with the selectors as names. It runs inside of an empty page, so
 * it can't use anything from outside of itself. The page that it reads is never shown, and none of its
 * code runs.
 */
export function readElements({
  html,
  url,
  wanted,
  texts = [],
  hidden = [],
}: Asked): { data: Written } | { problem: string } {
  const root = new DOMParser().parseFromString(html, 'text/html');
  const swaps = new Map(hidden.map(({ name, value, shown }) => [`${name}=${value}`, shown]));
  for (const element of swaps.size > 0 ? root.querySelectorAll('*') : []) {
    for (const one of element.attributes) {
      const shown = swaps.get(`${one.name}=${one.value}`);
      if (shown !== undefined) one.value = shown;
    }
  }
  const base = root.querySelector('base')?.getAttribute('href') ?? '';
  const from = URL.canParse(base, url) ? new URL(base, url).href : url;
  const MOST_ELEMENTS = 20_000;

  const skipped = 'SCRIPT STYLE NOSCRIPT TEMPLATE SVG IFRAME OBJECT'.split(' ');
  // Words in these belong to the sentence around them. Everything else starts a new one.
  const inline =
    'A ABBR B BDI BDO CITE CODE DATA DEL DFN EM FONT I INS KBD MARK Q S SAMP SMALL SPAN STRONG SUB SUP TIME U VAR WBR'.split(
      ' ',
    );
  const isSkipped = ({ tagName }: Element) => skipped.includes(tagName.toUpperCase());
  const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
  const wordsOf = (node: Node): string => {
    if (node.nodeType === 3) return (node as Text).data;
    if (!(node instanceof Element) || isSkipped(node)) return '';
    const inside = [...node.childNodes].map(wordsOf).join('');
    return inline.includes(node.tagName) ? inside : ` ${inside} `;
  };
  /** Only its own words, and not those of the elements inside of it. */
  const ownOf = (element: Element) =>
    [...element.childNodes].map((node) => (node.nodeType === 3 ? wordsOf(node) : ' ')).join('');

  const NUMBER =
    /(?<![\p{L}\p{N}.,])\d+(?:[.,'’\s]\d{3}(?!\d))*(?:[.,]\d+)?[kmb]?(?![\p{L}\p{N}]|[.,]\d)/giu;
  /** With two numbers in it, nobody can say which one is meant. */
  const countedBy = (element: Element): { number: string; words: string } | undefined => {
    const text = tidy(wordsOf(element));
    const [one, ...others] = text.match(NUMBER) ?? [];
    if (one === undefined || others.length > 0) return undefined;
    const words = text.replace(one, ' ').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    return /\d/.test(words) ? undefined : { number: one, words: tidy(words) };
  };

  /** The line that a list shows while nothing in it is picked, like "---------". */
  const isNone = (element: Element) =>
    element instanceof HTMLOptionElement &&
    element.value === '' &&
    !/[\p{L}\p{N}]/u.test(element.label);

  const written = (element: Element, name: string): string | undefined => {
    if (name === 'text') return isNone(element) ? '' : tidy(wordsOf(element));
    if (name === 'own') return tidy(ownOf(element));
    if (name === 'number' || name === 'words') return countedBy(element)?.[name];
    const value = element.getAttribute(name);
    if (value === null) return undefined;
    const isLink = /^(?:href|src|action|poster)$/.test(name) && URL.canParse(value, from);
    return isLink ? new URL(value, from).href : value.trim();
  };

  let count = 0;
  /** "> a" is right inside of it, and "+ a" right behind it. */
  const allOf = (element: Element | Document, selector: string): Element[] => {
    const isBehind = /^\s*[+~]/.test(selector);
    const parent = isBehind && element instanceof Element ? element.parentElement : undefined;
    if (!parent) return [...element.querySelectorAll(selector.replace(/^(?=\s*>)/, ':scope '))];
    const at = [...parent.children].indexOf(element as Element) + 1;
    return [...parent.querySelectorAll(`:scope > :nth-child(${at}) ${selector}`)];
  };
  /** The same for what someone wrote. Many say the thing itself once more: "(td.name)[](td)", or "(td.name)[](.)". */
  const wantedIn = (element: Element | Document, selector: string): Element[] => {
    const itself = element instanceof Element ? element : root.body;
    if (selector.trim() === '.') return [itself];
    const all = allOf(element, selector);
    const isIt = all.length === 0 && !/^\s*[>+~]/.test(selector) && itself.matches(selector);
    return isIt ? [itself] : all;
  };
  const read = (element: Element | Document, { attributes, inside }: Wanted): Written => {
    const data: Written = {};
    if (element instanceof Element) {
      for (const one of attributes) {
        const value = written(element, one.slice(1));
        if (value !== undefined) data[one] = value;
      }
    }
    for (const [name, more] of Object.entries(inside)) {
      const all = wantedIn(element, name.slice(1, -1));
      count += all.length;
      if (count > MOST_ELEMENTS) throw new RangeError(name);
      data[name] = all.map((one) => read(one, more));
    }
    return data;
  };
  if (wanted) {
    try {
      return { data: read(root, wanted) };
    } catch (error) {
      if (error instanceof RangeError)
        return { problem: `${error.message} is too much of the page.` };
      if (!(error instanceof DOMException)) throw error;
      const bad = /'([^']+)' is not a valid selector/.exec(error.message)?.[1] ?? '';
      const own = bad.replace(/^:scope (?:> :nth-child\(\d+\) (?=\s*[+~])|(?=\s*>))/, '');
      return { problem: `(${own}) is not a CSS selector.` };
    }
  }

  // From here on: what could there be to know?
  const LONG_LIST = 10;
  const [MOST_GROUPS, MOST_ROWS, MOST_INSIDE, MOST_ALONE, MOST_IN_CELL] = [50, 40, 40, 200, 200];
  /** Build tools make them up, and they are other ones next week. */
  const isRandom = (name: string) =>
    /(?:^|[-_])[a-z]*\d+[a-z]+\d+[a-z]*$|\d{3}|^(?:css|sc|jsx|emotion|svelte)-|^_/.test(name) ||
    (/[a-z]/.test(name) && /[A-Z]/.test(name.slice(1)) && /\d/.test(name));
  /** They say how it looks, or how it is right now. */
  const isLook = (name: string) =>
    /^-?(?:[mp][trblxyse]?|w|h|min|max|gap|space|text|font|bg|border|rounded|flex|grid|cols?|row|items|justify|self|inset|z|overflow|leading|tracking|shadow|opacity|d|fs|fw|lh|order|float|align|whitespace|break|ring|fill|stroke|object|top|left|right|bottom|size|basis|line|transition|duration|cursor|shrink|grow|inline|block|table|hidden|origin|rotate|scale|translate|animate|select|pointer|resize|snap|outline|decoration|accent|aspect|hover|focus|dark)(?:-|$)/.test(
      name,
    ) ||
    /^(?:absolute|relative|fixed|sticky|static|truncate|underline|uppercase|lowercase|capitalize|italic|container|clearfix|group|peer|prose|antialiased|first|last|odd|even|active|selected|current|open|visible|show|collapsed|loaded|lazy\w*|js-.*|is-.*|has-.*|no-.*|u-.*)$/.test(
      name,
    );
  /** A sign is green when something is open, and red when it is closed. */
  const isColor = (name: string) =>
    /(?:^|[-_])(?:red|green|blue|yellow|orange|gr[ae]y|purple|violet|pink|brown|teal|olive|black|white|success|danger|warning)$/i.test(
      name,
    );
  const isPlain = (name: string) => /^[A-Za-z][\w-]*$/.test(name) && !isRandom(name);
  /** The part that people wrote, of a name that a build tool made: it is still the same next week. */
  const writtenIn = (name: string) =>
    [
      /^[a-z]*css-[a-z\d]{5,}(-[A-Za-z][\w-]{2,})$/, // css-1b1mki6-Headline
      /^([A-Za-z][\w-]*_[\w-]+__)(?=[\w-]*(?:\d|[a-z][A-Z]))[\w-]{5,6}$/, // Card_title__x1Y2z
      /^(_[A-Za-z][\w-]*_)(?=[a-z]*\d)[a-z\d]{5,6}_\d+$/, // _title_1k3j4_12
      /^([A-Za-z][\w-]*-sc-)[a-z\d]{6,}-\d+$/, // Title-sc-1x2y3z-0
    ].flatMap((way) => way.exec(name)?.[1] ?? [])[0];
  /** What an element can be called, the best first. */
  const namesOf = (element: Element): string[] => {
    const said = ['itemprop', 'data-testid', 'data-test', 'data-qa', 'property'].flatMap((kind) => {
      const value = element.getAttribute(kind) ?? '';
      return isPlain(value) ? [`[${kind}=${value}]`] : [];
    });
    // What a field is called when it is sent is the one name that a site can't do without.
    const field = /^(?:input|select|textarea)$/.test(element.localName)
      ? (element.getAttribute('name') ?? '')
      : '';
    if (isPlain(field)) said.unshift(`[name=${field}]`);
    const all = [...element.classList];
    const isMade = all.some((name) => /^[a-z]*css-/.test(name));
    const classes = all.flatMap((name) => {
      const kept = writtenIn(name);
      if (kept) return [`[class*=${kept}]`];
      // Beside css-1b1mki6 is one like e1jhz7w10.
      const isPart = isMade && /^e[a-z\d]{6,}\d$/.test(name);
      return isPlain(name) && !isLook(name) && !isColor(name) && !isPart ? [`.${name}`] : [];
    });
    return [...said, ...classes];
  };
  const tagOf = (element: Element) => CSS.escape(element.localName);
  /** Short ones that all begin the same were given by a program, like #mwAg, #mwAw and #mwBA. */
  const begin = (id: string) => (id.length < 7 ? id.slice(0, 2) : '');
  const begins = new Map<string, number>();
  for (const { id } of root.querySelectorAll('[id]')) {
    begins.set(begin(id), (begins.get(begin(id)) ?? 0) + 1);
  }
  const isGiven = (id: string) => begin(id) !== '' && (begins.get(begin(id)) ?? 0) > 20;
  /** What comes only once on a page. */
  const idOf = ({ id }: Element) =>
    isPlain(id) && !/\d/.test(id) && !isGiven(id) ? `#${id}` : undefined;

  // What someone can choose is not what a page has to say.
  const left = [...skipped, 'SELECT', 'DATALIST', 'BUTTON'].join();
  const elements = [...root.body.querySelectorAll('*')].filter((one) => !one.closest(left));
  const often = new Map<string, number>();
  const called = new Map<Element, string[]>();
  for (const element of elements) {
    const names = namesOf(element);
    called.set(element, names);
    for (const name of names) {
      const key = tagOf(element) + name;
      often.set(key, (often.get(key) ?? 0) + 1);
    }
  }
  const countOf = (key: string) => often.get(key) ?? 0;

  /** One name for all that are of the same kind: the one that most of them have. */
  const kindOf = (element: Element): string => {
    const steps: string[] = [];
    for (
      let here: Element | null = element;
      here && here !== root.body;
      here = here.parentElement
    ) {
      const [name] = (called.get(here) ?? [])
        .map((one) => tagOf(here as Element) + one)
        .toSorted((a, b) => countOf(b) - countOf(a));
      const id = here === element ? undefined : idOf(here);
      steps.unshift(id ?? name ?? tagOf(here));
      if (id ?? name ?? here.localName === 'main') break;
    }
    return steps.length > 4 ? '' : steps.join(' > ');
  };

  /** The way to an element inside of another one, by the name that only this one has there. */
  const wayIn = (row: Element, element: Element, countIn: (name: string) => number): string => {
    const steps: string[] = [];
    const { cell } = columnOf(element) ?? {};
    for (let here = element; here !== row; here = here.parentElement as Element) {
      const tag = tagOf(here);
      if (here === cell && here.parentElement === row) {
        steps.unshift(`${tag}:nth-child(${cell.cellIndex + 1})`);
        break;
      }
      const names = (called.get(here) ?? []).map((one) => tag + one);
      const [name] = names.toSorted((a, b) => countIn(a) - countIn(b));
      const isHeading = /^(?:h[1-6]|time)$/.test(tag) && countIn(tag) === 1;
      // The styles of a table are often the same in a few of its columns.
      const isIts = !cell || (name !== undefined && countIn(name) === 1);
      if (isIts && (name ?? isHeading)) {
        steps.unshift(name ?? tag);
        return steps.join(' > ');
      }
      const same = [...(here.parentElement as Element).children].filter(
        (one) => one.localName === here.localName,
      );
      // A few links or lines beside each other are a list, like tags.
      const isList = /^(?:a|li)$/.test(tag);
      const nth = [...(here.parentElement as Element).children].indexOf(here) + 1;
      steps.unshift(same.length > 1 && !isList ? `${tag}:nth-child(${nth})` : tag);
      if (steps.length > 3) return '';
    }
    return `> ${steps.join(' > ')}`;
  };

  /** The words that someone was looking for, in another color. */
  const MARKED = /(?:^|[-_])(?:search)?(?:match(?:ed)?|highlight(?:ed)?|hit|marked?|hl)(?:$|[-_])/i;
  /** Only for those who can't see the page, and mostly the same once more. */
  const UNSEEN = /^(?:visually-?hidden|sr-only|screen-?reader(?:-text)?|a11y-hidden)$/i;
  /** Only for how the words look, or where a line can end. */
  const isStyle = (element: Element) =>
    (element.tagName === 'SPAN' && [...element.classList].some((name) => MARKED.test(name))) ||
    /^(?:B|I|EM|STRONG|MARK|BR|WBR|SUB|SUP|CODE|U|S|SMALL|FONT|ABBR|KBD)$/.test(element.tagName) ||
    (element.tagName === 'A' && Boolean(tidy(ownOf(element.parentElement as Element))));
  /** Paragraphs that are only paragraphs, one after the other, are one text. */
  const isProse = (element: Element) => {
    const said = [...element.children].filter((one) => !isSkipped(one) && tidy(wordsOf(one)));
    const parts = said.filter((one) => !isStyle(one));
    // A list with links leads somewhere, and is more than words.
    const isPart = (one: Element) =>
      !one.className &&
      (/^(?:P|PRE|BLOCKQUOTE)$/.test(one.tagName) ||
        (/^[UO]L$/.test(one.tagName) && !one.querySelector('a')));
    const isLong = parts.length > 1 || (parts.length === 1 && Boolean(tidy(ownOf(element))));
    return isLong && parts.some(({ tagName }) => tagName === 'P') && parts.every(isPart);
  };
  /** What is written on it itself, when there is something. */
  const saidBy = (element: Element): Written | undefined => {
    const data: Written = {};
    if ([...element.classList].some((name) => UNSEEN.test(name))) return undefined;
    const own = tidy(ownOf(element));
    const others = [...element.children].filter(
      (one) => !isSkipped(one) && !isStyle(one) && tidy(wordsOf(one)),
    );
    if (isProse(element)) return { '@text': tidy(wordsOf(element)) };
    const date = element.localName === 'time' ? element.getAttribute('datetime') : null;
    const isAgo = /\d\s*\w+ ago\b|^\d+\s?[a-z]{1,2}$|yesterday|\bjust now\b/i.test(own);
    if (date && (isAgo || !own)) data['@datetime'] = date.trim();
    else if (own)
      data[others.length > 0 ? '@own' : '@text'] = others.length > 0 ? own : tidy(wordsOf(element));
    const link = element.localName === 'a' ? written(element, 'href') : undefined;
    if (link && /^https?:/.test(link)) data['@href'] = link;
    const alt = element.localName === 'img' ? tidy(element.getAttribute('alt') ?? '') : '';
    if (alt) data['@alt'] = alt;
    return Object.keys(data).length > 0 ? data : undefined;
  };
  const heads = new Map<Element, HTMLTableRowElement | undefined>();
  const headOf = (table: HTMLTableElement) => {
    const isHead = (row: HTMLTableRowElement) =>
      row.cells.length > 1 && [...row.cells].every((cell) => cell.localName === 'th');
    if (!heads.has(table)) heads.set(table, [...table.rows].find(isHead));
    return heads.get(table);
  };
  /** A cell of a table that has heads, and what its head says. */
  const columnOf = (element: Element): { cell: HTMLTableCellElement; name: string } | undefined => {
    const cell = element.closest<HTMLTableCellElement>('td, th');
    const row = cell?.closest('tr');
    const table = row?.closest('table');
    const head = table && headOf(table);
    if (!cell || !row || !head || head === row) return undefined;
    const its = head.cells[cell.cellIndex];
    if (!its || head.cells.length !== row.cells.length) return undefined;
    return { cell, name: tidy(wordsOf(its)) };
  };
  /** What the page itself calls it: the head of a column, or the words before it, like "License:". */
  const labelOf = (element: Element): string | undefined => {
    const column = columnOf(element);
    if (column) return column.name;
    const beside = element.previousElementSibling;
    if (element.localName === 'dd' && beside?.localName === 'dt') return tidy(wordsOf(beside));
    const parent = element.parentElement;
    const around = parent?.children.length === 1 ? tidy(ownOf(parent)) : '';
    return [beside ? tidy(wordsOf(beside)) : '', around].find((text) => text.endsWith(':'));
  };
  /** Then all of a cell is one value, also when some of it is a link. */
  const inCell = (element: Element): Written | undefined => {
    const { cell } = columnOf(element) ?? {};
    if (!cell || cell.querySelector('time')) return saidBy(element);
    const words = tidy(wordsOf(cell));
    if (words.length > MOST_IN_CELL) return saidBy(element);
    if (element === cell) return words ? { '@text': words } : undefined;
    const { '@text': _, '@own': __, ...rest } = saidBy(element) ?? {};
    return Object.keys(rest).length > 0 ? rest : undefined;
  };
  const said = new Map<Element, Written>();
  const inText = new Set<Element | null>();
  for (const element of elements) {
    if (isProse(element) || inText.has(element.parentElement)) inText.add(element);
    const one = inText.has(element.parentElement) ? undefined : inCell(element);
    if (!one) continue;
    const label = labelOf(element);
    if (label && label.length < 40) one['@called'] = label;
    const isCell = element === columnOf(element)?.cell;
    const around = isCell ? element.querySelector('a') : element.closest('a');
    const to = around ? written(around, 'href') : undefined;
    if (to && /^https?:/.test(to)) one['@in'] = to;
    said.set(element, one);
  }

  const kinds = new Map<string, Element[]>();
  for (const element of elements) {
    const kind = kindOf(element);
    if (kind) kinds.set(kind, [...(kinds.get(kind) ?? []), element]);
  }
  const insideOf = (row: Element) => [...row.querySelectorAll('*')].filter((one) => said.has(one));
  const groups = [...kinds]
    .filter(([, all]) => all.length > 1)
    .map(([kind, all]) => {
      const some = all.slice(0, 5).map((row) => insideOf(row).length);
      const parts = Math.min(some.toSorted((a, b) => a - b)[Math.floor(some.length / 2)] ?? 0, 10);
      return { kind, worth: Math.min(all.length, 30) * (parts + 1) ** 2, parts };
    })
    .filter(({ parts }) => parts > 0)
    .toSorted((a, b) => b.worth - a.worth)
    .slice(0, MOST_GROUPS);

  const data: Written = {};
  /** For each long list: is this in one of its columns? */
  const lists: ((element: Element) => boolean)[] = [];
  for (const { kind } of groups) {
    // Another one can fit the same name, and then it is a row too.
    const rows = allOf(root, kind).slice(0, MOST_ROWS);
    const counts = new Map<string, number>();
    /** How many a row can have. In each row the way to something has to be the same one. */
    const countIn = (name: string) => {
      const most =
        counts.get(name) ?? Math.max(...rows.map((row) => row.querySelectorAll(name).length));
      counts.set(name, most);
      return most;
    };
    const rowsWith = new Map<string, Set<Element>>();
    lists.push((element) => {
      const row = element.closest(kind);
      if (!row || row === element || rows.length < LONG_LIST) return false;
      const there = rowsWith.get(wayIn(row, element, countIn))?.size ?? 0;
      return there >= rows.length * 0.8;
    });
    data[`(${kind})`] = rows.map((row) => {
      const inside: Written = { ...said.get(row) };
      for (const one of insideOf(row).slice(0, MOST_INSIDE)) {
        const way = wayIn(row, one, countIn);
        rowsWith.set(way, (rowsWith.get(way) ?? new Set()).add(row));
        // All that fit it, also those that say nothing: the second one has to be the second one again.
        if (way) inside[`(${way})`] ??= allOf(row, way).map((other) => said.get(other) ?? {});
      }
      return inside;
    });
  }
  let alone = 0;
  for (const [element, what] of said) {
    const id = idOf(element);
    const [name] = (called.get(element) ?? [])
      .map((one) => tagOf(element) + one)
      .toSorted((a, b) => countOf(a) - countOf(b));
    const only = id ?? (element.localName === 'h1' ? 'h1' : name);
    if (!only || data[`(${only})`] || allOf(root, only).length !== 1) continue;
    if (lists.some((isIn) => isIn(element))) continue;
    data[`(${only})`] = [what];
    if (++alone >= MOST_ALONE) break;
  }

  /** The way to this one and no other, however plain it is. */
  const wayTo = (element: Element): string => {
    let way = '';
    for (let here = element; ; here = here.parentElement as Element) {
      const tag = tagOf(here);
      const longer = (step: string) => (way ? `${step} > ${way}` : step);
      const isOnly = (step: string) => allOf(root, longer(step)).length === 1;
      const names = namesOf(here).map((name) => tag + name);
      const own = idOf(here) ?? names.toSorted((a, b) => countOf(a) - countOf(b))[0];
      if (own && isOnly(own)) return longer(own);
      const all = [...(here.parentElement?.children ?? [])];
      const isOneOfMany = all.filter((one) => one.localName === here.localName).length > 1;
      way = longer((own ?? tag) + (isOneOfMany ? `:nth-child(${all.indexOf(here) + 1})` : ''));
      const isTold = /^(?:h1|main|body)$/.test(tag) || way.includes('.') || way.includes('#');
      if (tag === 'body' || (isTold && allOf(root, way).length === 1)) return way;
    }
  };
  const lettersOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const asked = new Set(texts.map(lettersOf).filter(Boolean));
  const saysIt = (element: Element) =>
    asked.has(lettersOf(wordsOf(element))) ||
    (element.localName === 'a' && asked.has(lettersOf(written(element, 'href') ?? '')));
  /** What a field holds now, and how to read that. What else one could pick there is not on the page. */
  const heldIn = (field: Element): { way: string; what: Written } | undefined => {
    if (field instanceof HTMLSelectElement) {
      const [picked] = field.selectedOptions;
      const way = `${wayTo(field)} option:checked`;
      return picked && { way, what: { '@text': tidy(wordsOf(picked)) } };
    }
    if (!(field instanceof HTMLInputElement)) return undefined;
    const isShown = /^(?:text|search|email|tel|url|number|date|time|month|week|datetime-local)$/;
    const value = field.getAttribute('value')?.trim();
    return isShown.test(field.type) && value
      ? { way: wayTo(field), what: { '@value': value } }
      : undefined;
  };
  for (const field of asked.size > 0 ? root.body.querySelectorAll('input, select') : []) {
    const { way, what } = heldIn(field) ?? {};
    if (!what || !asked.has(lettersOf(String(Object.values(what)[0])))) continue;
    const [label] = (field as HTMLInputElement).labels ?? [];
    const called = label ? tidy(ownOf(label)).replace(/\s*:$/, '') : '';
    data[`(${way})`] ??= [{ ...what, ...(called && called.length < 40 && { '@called': called }) }];
  }
  for (const element of asked.size > 0 ? root.body.querySelectorAll('*') : []) {
    if (element.closest([...skipped, 'SELECT', 'DATALIST'].join()) || !saysIt(element)) continue;
    // The smallest one that says it.
    if ([...element.children].some((one) => !isStyle(one) && saysIt(one))) continue;
    const way = wayTo(element);
    const link = element.localName === 'a' ? written(element, 'href') : undefined;
    const what = { '@text': tidy(wordsOf(element)), ...(link && { '@href': link }) };
    data[`(${way})`] ??= [what];
    said.set(element, said.get(element) ?? what);
  }

  // What a page says by its name, like "License: MIT". Its words stay the same when things move.
  type Name = 'th' | 'td' | '@text' | '@own' | '@words';
  const [LONGEST_NAME, MOST_TOLD] = [40, 300];
  const nameOf = (element: Element, kind: Name): string => {
    if (kind === '@text') return tidy(wordsOf(element));
    if (kind === '@own') return tidy(ownOf(element));
    if (kind === '@words') return countedBy(element)?.words ?? '';
    const cell = element.querySelector(kind);
    return cell ? tidy(wordsOf(cell)) : '';
  };
  const isName = (text: string) =>
    text.length < LONGEST_NAME && /\p{L}{2}/u.test(text) && !/["\]{}]/.test(text);
  const counts = new Map<string, Map<string, number>>();
  /** How many on the page have this name. */
  const countNamed = (tag: string, kind: Name, name: string): number => {
    const known = counts.get(tag + kind) ?? new Map<string, number>();
    if (!counts.has(tag + kind)) {
      counts.set(tag + kind, known);
      for (const one of allOf(root, tag)) {
        const its = nameOf(one, kind).toLowerCase();
        known.set(its, (known.get(its) ?? 0) + 1);
      }
    }
    return known.get(name.toLowerCase()) ?? 0;
  };
  /** Where there is only one with this name: on the page, or in a part of it that has a name itself. */
  const placeOf = (element: Element, kind: Name, name: string): string | undefined => {
    const tag = tagOf(element);
    if (countNamed(tag, kind, name) === 1) return tag;
    const same = (one: Element) => nameOf(one, kind).toLowerCase() === name.toLowerCase();
    for (let here = element.parentElement; here && here !== root.body; here = here.parentElement) {
      const its = (called.get(here) ?? []).map((one) => tagOf(here as Element) + one);
      const own = idOf(here) ?? its.find((one) => countOf(one) === 1);
      if (own && allOf(here, tag).filter(same).length === 1) return `${own} ${tag}`;
    }
    return undefined;
  };
  interface Told {
    /** What has the name, or has it in it. */
    of: Element;
    kind: Name;
    name: string;
    /** From there to the value. */
    way: string;
  }
  const toldBy = (element: Element): Told | undefined => {
    const [tag, parent, before] = [
      tagOf(element),
      element.parentElement,
      element.previousElementSibling,
    ];
    const row = element.closest('tr');
    if (row) {
      const cell = element.closest<HTMLTableCellElement>('td, th');
      const [first] = row.cells;
      const kind = first?.localName === 'th' ? 'th' : 'td';
      // Below the heads of a table each row is a thing of its own.
      if (!cell || !first || cell === first || (kind === 'td' && columnOf(element)))
        return undefined;
      const isWhole = tidy(wordsOf(cell)) === tidy(wordsOf(element));
      if (!isWhole && cell.querySelectorAll(tag).length > 1) return undefined;
      const same = [...row.cells].filter(({ localName }) => localName === cell.localName);
      const which = same.length > 1 ? `:nth-child(${cell.cellIndex + 1})` : '';
      const way = tagOf(cell) + which + (isWhole ? '' : ` ${tag}`);
      return { of: row, kind, name: nameOf(row, kind), way };
    }
    if (!parent) return undefined;
    const own = tidy(ownOf(parent));
    const others = [...parent.children].filter((one) => tidy(wordsOf(one)));
    // What is said around it can have a date in it, or a count.
    if (own && others.length === 1 && !/\d/.test(own)) {
      return { of: parent, kind: '@own', name: own, way: `> ${tag}` };
    }
    if (own || !before) return undefined;
    const name = nameOf(before, '@text');
    const isPair = others.length === 2 || /^(?:dt|label|strong|b|h[2-6])$/.test(before.localName);
    if (!(isPair || name.endsWith(':')) || (/\d/.test(name) && before.localName !== 'dt')) {
      return undefined;
    }
    return { of: before, kind: '@text', name, way: `+ ${tag}` };
  };
  /** All the way out to where something else is said. */
  const wholeOf = (element: Element): Element => {
    const { parentElement: around } = element;
    const isAlone =
      around && around !== root.body && around.children.length === 1 && !tidy(ownOf(around));
    return isAlone && !/^(?:td|th|dd)$/.test(element.localName) ? wholeOf(around) : element;
  };
  const through: Wanted = { attributes: [], inside: {} };
  const insideOne = (all: Wanted, name: string): Wanted => {
    const inside = all.inside[name] ?? { attributes: [], inside: {} };
    all.inside[name] = inside;
    return inside;
  };
  const readsOn = (all: Wanted, attribute: string) => {
    if (!all.attributes.includes(attribute)) all.attributes.push(attribute);
  };
  const ways: Written[] = [];
  const taken = new Set<string>();
  for (const [element, what] of said) {
    if (ways.length >= MOST_TOLD) break;
    const whole = wholeOf(element);
    const told = tidy(wordsOf(element)).length <= MOST_IN_CELL ? toldBy(whole) : undefined;
    if (!told || !isName(told.name)) continue;
    const place = placeOf(told.of, told.kind, told.name);
    if (!place) continue;
    const row = insideOne(through, `(${place})`);
    if (told.kind.startsWith('@')) readsOn(row, told.kind);
    else readsOn(insideOne(row, `(${told.kind})`), '@text');
    const its = told.kind.startsWith('@') ? told.kind : `(${told.kind})`;
    const start = `(${place})[${its}=${told.name}](${told.way})`;
    const value = insideOne(row, `(${told.way})`);
    const link = what['@href'];
    const isLink = typeof link === 'string';
    const toLink = whole === element ? `${start}@href` : `${start}(a)@href`;
    for (const way of [start, ...(isLink ? [toLink] : [])]) {
      if (taken.has(way)) continue;
      taken.add(way);
      ways.push({ '@way': way, '@called': told.name.replace(/\s*:$/, '') });
    }
    readsOn(value, '@text');
    if (isLink) readsOn(whole === element ? value : insideOne(value, '(a)'), '@href');
  }
  // And like "2 Closed", where the name is what is said beside the number.
  const counted: Written[] = [];
  for (const element of said.keys()) {
    if (counted.length >= MOST_TOLD) break;
    const name = nameOf(element, '@words');
    const place = isName(name) && placeOf(element, '@words', name);
    if (!place) continue;
    const its = insideOne(through, `(${place})`);
    for (const one of ['@words', '@number']) readsOn(its, one);
    counted.push({ '@way': `(${place})[@words=${name}]@number`, '@called': name });
  }
  if (ways.length + counted.length > 0) {
    data['@told'] = [{ ...read(root, through), '@ways': ways, '@counted': counted }];
  }

  const isData = (link: Element) =>
    /\bjson\b/.test(link.getAttribute('type') ?? '') ||
    /\.json(?:[?#]|$)/.test(link.getAttribute('href') ?? '');
  const links = [...root.querySelectorAll('link[href][rel~=alternate], a[href]')].filter(isData);
  const to = [...new Set(links.map((link) => written(link, 'href') ?? ''))];
  if (to.length > 0) data['@data'] = to.map((address) => ({ '@href': address }));
  return { data };
}
