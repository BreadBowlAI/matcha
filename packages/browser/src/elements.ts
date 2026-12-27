import type { Wanted } from '@matcha/manifest';

/**
 * An element of a page as data: what is written on it, and what is inside of it, by selector. "@called" is
 * what the page calls it, and "@in" is where the link around it leads.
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
}: Asked): { data: Written } | { problem: string } {
  const root = new DOMParser().parseFromString(html, 'text/html');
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

  const written = (element: Element, name: string): string | undefined => {
    if (name === 'text') return tidy(wordsOf(element));
    if (name === 'own') return tidy(ownOf(element));
    const value = element.getAttribute(name);
    if (value === null) return undefined;
    const isLink = /^(?:href|src|action|poster)$/.test(name) && URL.canParse(value, from);
    return isLink ? new URL(value, from).href : value.trim();
  };

  let count = 0;
  /** "> a" is right inside of it. */
  const allOf = (element: Element | Document, selector: string) => [
    ...element.querySelectorAll(selector.replace(/^(?=\s*[>+~])/, ':scope ')),
  ];
  const read = (element: Element | Document, { attributes, inside }: Wanted): Written => {
    const data: Written = {};
    if (element instanceof Element) {
      for (const one of attributes) {
        const value = written(element, one.slice(1));
        if (value !== undefined) data[one] = value;
      }
    }
    for (const [name, more] of Object.entries(inside)) {
      const all = allOf(element, name.slice(1, -1));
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
      return { problem: `(${bad.replace(/^:scope (?=\s*[>+~])/, '')}) is not a CSS selector.` };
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
    const all = [...element.classList];
    const isMade = all.some((name) => /^[a-z]*css-/.test(name));
    const classes = all.flatMap((name) => {
      const kept = writtenIn(name);
      if (kept) return [`[class*=${kept}]`];
      // Beside css-1b1mki6 is one like e1jhz7w10.
      const isPart = isMade && /^e[a-z\d]{6,}\d$/.test(name);
      return isPlain(name) && !isLook(name) && !isPart ? [`.${name}`] : [];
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
  for (const element of asked.size > 0 ? root.body.querySelectorAll('*') : []) {
    if (element.closest(skipped.join()) || !saysIt(element)) continue;
    // The smallest one that says it.
    if ([...element.children].some((one) => !isStyle(one) && saysIt(one))) continue;
    const way = wayTo(element);
    const link = element.localName === 'a' ? written(element, 'href') : undefined;
    const what = { '@text': tidy(wordsOf(element)), ...(link && { '@href': link }) };
    data[`(${way})`] ??= [what];
  }
  return { data };
}
