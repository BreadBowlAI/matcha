import {
  checkSite,
  isEnding,
  key as keyName,
  MatchaError,
  type Thing,
  things,
} from '@matcha/protocol';
import { type AnyNode, type Comment, type Expression, type Pattern, parse } from 'acorn';
import { type Path, pathOf } from './fields.ts';
import { isOn, type Manifest, type Page, problemIn, type Rule } from './manifest.ts';
import { type Asking, type Doing, type Header, type Shortcut, unclearIn } from './shortcuts.ts';

/** What stands for a part of a page, before and after it says what to do with it. */
class Part {
  readonly rule: Rule;
  readonly isDone: boolean;

  constructor(rule: Rule, isDone = false) {
    this.rule = rule;
    this.isDone = isDone;
  }
}

/** What stands for one step of a shortcut. */
class Step {
  readonly doing: Doing;

  constructor(doing: Doing) {
    this.doing = doing;
  }
}

/** What a cookie of the site holds, as something to send along. */
class Cookie {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }
}

/** The verbs that take only texts, and how each is written. */
const verbs = {
  go: ["go('/orders')", ([address = '']): Doing => ({ do: 'go', address })],
  click: ["click('Send')", ([name = '']): Doing => ({ do: 'click', name })],
  fill: [
    "fill('Message', '{text}')",
    ([name = '', value = '']): Doing => ({ do: 'set', name, value }),
  ],
  press: ["press('Enter')", ([key = '']): Doing => ({ do: 'key', key })],
  see: ["see('Sent')", ([text = '']): Doing => ({ do: 'see', text })],
} satisfies Record<string, [example: string, make: (given: string[]) => Doing]>;
type Word = keyof typeof verbs | 'get' | 'cookie';
const words = [...Object.keys(verbs), 'get', 'cookie'] as Word[];
class Verb {
  readonly name: Word;

  constructor(name: Word) {
    this.name = name;
  }
}
const GET = "get('/search.json?q={words}', { title: 'items[].title' })";

/** What the code can hold. Nothing else exists in there: no internet, no files, no clock. */
type Value = string | Part | Step | Verb | Cookie | Value[] | Group | typeof SITE | Manifest;
class Group {
  readonly all = new Map<string, Value>();
  /** Where each one is written. */
  readonly places = new Map<string, AnyNode>();

  set(name: string, value: Value, place: AnyNode): void {
    this.all.set(name, value);
    this.places.set(name, place);
  }
}
const SITE = Symbol('site');

/** Far more than anyone writes by hand. */
const [MOST_LETTERS, MOST_VALUES] = [50_000, 1_000];

const FILE = /^[\w./~-]+\.[jt]s$/;

const CAN = `It can use: site, ${things.join(', ')}, .hide(), .linksTo(), ${words.join(', ')}.`;

/**
 * Reads a manifest. It looks like code, and so an editor can help to write it, but nobody runs it: this
 * goes through it and works out the few things that a manifest can say. All others are a mistake. So one
 * from a stranger can do no more than hide something, and have steps that someone may ask for by name.
 */
export function readManifest(code: string): Manifest {
  if (code.length > MOST_LETTERS) throw mistake('This is too long for a manifest.');
  if (FILE.test(code)) {
    const problem = 'This is the name of a file. Give what is in it.';
    throw new MatchaError('BAD_INPUT', problem, { next: `manifest set - < ${code}` });
  }
  try {
    return new Reader().read(code);
  } catch (error) {
    if (error instanceof MatchaError) throw error;
    // Someone wrote thousands of brackets inside each other.
    if (error instanceof RangeError) throw mistake('This is too much inside each other.');
    if (!(error instanceof SyntaxError)) throw error;
    const { loc } = error as SyntaxError & { loc?: { line: number } };
    const what = error.message.replace(/ \(\d+:\d+\)$/, '');
    throw mistake(`${what}. A manifest needs no types of its own.`, loc?.line);
  }
}

const mistake = (problem: string, line?: number) =>
  new MatchaError('BAD_INPUT', line === undefined ? problem : `Line ${line}: ${problem}`);

const wrong = (node: AnyNode, problem: string) => mistake(problem, node.loc?.start.line);

class Reader {
  readonly #names = new Map<string, Value>();
  /** The ones that have a line to themselves. */
  #comments: Comment[] = [];
  #count = 0;

  read(code: string): Manifest {
    const comments: Comment[] = [];
    const { body } = parse(code, {
      ...{ ecmaVersion: 'latest', sourceType: 'module', locations: true },
      onComment: comments,
    });
    this.#comments = comments.filter(
      ({ start, loc }) => !code.slice(start - (loc?.start.column ?? 0), start).trim(),
    );
    let found: Value | undefined;
    for (const node of body) {
      if (node.type === 'ImportDeclaration') {
        if (node.source.value !== 'matcha') {
          throw wrong(node, `A manifest can only import from 'matcha'.`);
        }
        for (const one of node.specifiers) {
          const name = one.type === 'ImportSpecifier' ? nameOf(one.imported) : undefined;
          const value = name === undefined ? undefined : wordFor(name);
          if (!value) throw wrong(one, `There is no ${name ?? one.local.name} in 'matcha'. ${CAN}`);
          this.#names.set(one.local.name, value);
        }
      } else if (node.type === 'VariableDeclaration' && node.kind === 'const') {
        for (const { id, init } of node.declarations) {
          if (id.type !== 'Identifier' || !init) throw wrong(node, 'Write it like: const x = …');
          this.#names.set(id.name, this.#value(init));
        }
      } else if (node.type === 'ExportDefaultDeclaration') {
        found = this.#value(node.declaration as Expression);
      } else if (node.type !== 'EmptyStatement') {
        throw wrong(node, 'A manifest only has import, const and export default.');
      }
    }
    if (isManifest(found)) return found;
    throw mistake(`It has to end with: export default site('example.com', { … })`);
  }

  #value(node: Expression): Value {
    if (++this.#count > MOST_VALUES) throw wrong(node, 'This is too much for a manifest.');
    switch (node.type) {
      case 'Literal':
        if (typeof node.value !== 'string') break;
        // From something that Matcha has shown. What it stands for is not in there.
        if (/\[(?:hidden|secret)\b[^\]]*\]/.test(node.value)) {
          throw wrong(node, `${node.value} stands for a secret, and a manifest can't have one.`);
        }
        return node.value;
      case 'TemplateLiteral':
        return this.#text(node.quasis, node.expressions);
      case 'Identifier': {
        const value = this.#names.get(node.name);
        if (value !== undefined) return value;
        const isWord = wordFor(node.name) !== undefined;
        const why = isWord ? `Import it first: import { ${node.name} } from 'matcha'` : CAN;
        throw wrong(node, `There is no ${node.name} here. ${why}`);
      }
      case 'ArrayExpression':
        return node.elements.flatMap((one): Value[] => {
          if (!one) throw wrong(node, 'There is an empty place in this list.');
          if (one.type !== 'SpreadElement') return [this.#value(one)];
          const all = this.#value(one.argument);
          if (!Array.isArray(all)) throw wrong(one, 'Only a list can go in a list with "…".');
          this.#count += all.length;
          return all;
        });
      case 'ObjectExpression': {
        const group = new Group();
        for (const one of node.properties) {
          if (one.type === 'SpreadElement') {
            const all = this.#value(one.argument);
            if (!(all instanceof Group)) throw wrong(one, 'Only { … } can go in here with "…".');
            for (const [name, value] of all.all) group.set(name, value, one);
            continue;
          }
          if (one.kind !== 'init' || one.method || one.computed) {
            throw wrong(one, 'Write it like: name: value');
          }
          group.set(nameOf(one.key), this.#value(one.value), one);
        }
        return group;
      }
      case 'CallExpression':
        return this.#called(node);
      case 'MemberExpression': {
        const name = nameOf(node.property as Expression);
        if (this.#value(node.object as Expression) instanceof Part) {
          throw wrong(node, `Write it with brackets: .${name}()`);
        }
        break;
      }
    }
    throw wrong(node, `A manifest can't do this. ${CAN}`);
  }

  /** What the comment right above something says. */
  #above(node: AnyNode): string {
    let line = node.loc?.start.line ?? 0;
    const words: string[] = [];
    for (const { type, value, loc } of this.#comments.toReversed()) {
      if (loc?.end.line !== line - 1) continue;
      line = loc.start.line;
      const lines = value
        .split('\n')
        .map((one) => one.replace(type === 'Block' ? /^\s*\*/ : '', ''));
      words.unshift(...lines.map((one) => one.trim()).filter(Boolean));
    }
    return words.join('\n');
  }

  #text(
    quasis: { value: { cooked?: string | null | undefined } }[],
    expressions: Expression[],
  ): string {
    return quasis.reduce((text, { value }, at) => {
      const node = expressions[at];
      const inside = node ? this.#value(node) : '';
      if (typeof inside !== 'string' && node) throw wrong(node, 'Only text can go in a text.');
      const all = `${text}${value.cooked ?? ''}${String(inside)}`;
      if (all.length > MOST_LETTERS) throw mistake('This is too long for a manifest.');
      return all;
    }, '');
  }

  #called(node: Extract<Expression, { type: 'CallExpression' }>): Value {
    const { callee } = node;
    // A word that does not exist is the first thing to know, whatever is in its brackets.
    if (callee.type === 'Identifier') this.#value(callee);
    const given = node.arguments.map((one) => {
      if (one.type === 'SpreadElement') throw wrong(one, `A manifest can't do this. ${CAN}`);
      return this.#value(one);
    });
    if (callee.type === 'MemberExpression' && !callee.computed) {
      const part = this.#value(callee.object as Expression);
      const name = nameOf(callee.property as Expression);
      if (part instanceof Part) return calledOn(node, part, name, given);
    } else if (callee.type !== 'Super') {
      const called = this.#value(callee);
      if (called === SITE) return siteFrom(node, given, (one) => this.#above(one));
      if (called instanceof Verb) {
        if (called.name === 'cookie') return cookieFrom(node, given);
        if (called.name === 'get') return new Step(askingFrom(node, given));
        return new Step(doingFrom(node, called.name, given));
      }
    }
    throw wrong(node, `A manifest can't do this. ${CAN}`);
  }
}

const isThing = (name: string): name is Thing => things.includes(name as Thing);
const isVerb = (name: string): name is Word => words.includes(name as Word);
const wordFor = (name: string): Value | undefined => {
  if (name === 'site') return SITE;
  if (isVerb(name)) return new Verb(name);
  return isThing(name) ? new Part({ hide: name }) : undefined;
};

const isManifest = (value: Value | undefined): value is Manifest =>
  typeof value === 'object' && 'everywhere' in value;

const nameOf = (node: Expression | Pattern | AnyNode): string =>
  node.type === 'Identifier' ? node.name : node.type === 'Literal' ? String(node.value) : '';

/** image.linksTo('/in/*').hide() */
function calledOn(node: AnyNode, { rule, isDone }: Part, name: string, given: Value[]): Part {
  if (isDone) throw wrong(node, `Nothing comes after .hide(). Put .${name}() before it.`);
  if (name === 'hide') {
    if (given.length > 0) throw wrong(node, 'Nothing goes in the brackets of .hide().');
    return new Part(rule, true);
  }
  if (name !== 'linksTo') throw wrong(node, `There is no .${name}(). ${CAN}`);
  if (rule.hide !== 'image') throw wrong(node, `Only an image can have .linksTo().`);
  const [address] = given;
  if (typeof address !== 'string') {
    throw wrong(node, 'Say where the link goes: .linksTo("/in/*")');
  }
  const problem = problemIn(address);
  if (problem) throw wrong(node, problem);
  if (rule.linksTo !== undefined) throw wrong(node, 'Say .linksTo() only once.');
  return new Part({ ...rule, linksTo: address });
}

/** click('Send') */
function doingFrom(node: AnyNode, verb: keyof typeof verbs, given: Value[]): Doing {
  const [example, make] = verbs[verb];
  const isText = (one: Value): one is string => typeof one === 'string' && one.trim() !== '';
  const count = example.split("', '").length;
  if (given.length !== count || !given.every(isText)) {
    throw wrong(node, `Write it like: ${example}`);
  }
  const doing = make(given);
  if (doing.do === 'key' && !keyName.safeParse(doing.key).success) {
    throw wrong(node, `${doing.key} is not a key. Use one like Enter, Escape or ArrowDown.`);
  }
  if (doing.do === 'go') checkAddress(node, doing.address, example);
  return doing;
}

/** It can also begin with a blank, when the site itself says where to go. */
function checkAddress(node: AnyNode, address: string, example: string): void {
  if (/^(?:\/(?!\/)|https:\/\/|\{[a-z]\w*\})/i.test(address)) return;
  throw wrong(node, `"${address}" is not an address of this site. Write it like: ${example}`);
}

/** get('/search.json?q={words}', { title: 'items[].title' }, { headers: { … } }) */
function askingFrom(node: AnyNode, [address, fields, more, ...others]: Value[]): Asking {
  if (typeof address !== 'string' || others.length > 0) throw wrong(node, `Write it like: ${GET}`);
  checkAddress(node, address, GET);
  if (!(fields instanceof Group) || fields.all.size === 0) {
    throw wrong(node, `Say what to read from the answer. Write it like: ${GET}`);
  }
  const read = [...fields.all].map(([name, where]): [string, Path] => {
    const place = fields.places.get(name) ?? node;
    if (!/^[a-z]\w*$/i.test(name)) {
      throw wrong(place, `"${name}" is not a name for a field. Use one like title.`);
    }
    const path = typeof where === 'string' ? pathOf(where) : undefined;
    if (path) return [name, path];
    const said = typeof where === 'string' ? `"${where}"` : 'This';
    throw wrong(
      place,
      `${said} does not say where ${name} is. Write it like: ${name}: 'items[].${name}'. [] is all of a list, and [0] is the first.`,
    );
  });
  return {
    ...{ do: 'get', address, fields: Object.fromEntries(read) },
    headers: more === undefined ? {} : headersFrom(node, more),
  };
}

/** The browser decides about these by itself, so what a manifest says would be left out in silence. */
const NOT_YOURS =
  /^(?:accept-(?:charset|encoding)|access-control-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|permissions-policy|proxy-.*|referer|sec-.*|set-cookie|te|trailer|transfer-encoding|upgrade|user-agent|via)$/i;

/** Can a manifest say this header? */
export const mayBeSent = (header: string) => !NOT_YOURS.test(header);

function headersFrom(node: AnyNode, more: Value): Record<string, Header> {
  const headers =
    more instanceof Group && more.all.size === 1 ? more.all.get('headers') : undefined;
  if (!(headers instanceof Group)) {
    throw wrong(node, `Only headers can come after that: { headers: { 'x-app': 'web' } }`);
  }
  const all = [...headers.all].map(([name, value]): [string, Header] => {
    const place = headers.places.get(name) ?? node;
    if (!/^[\w-]+$/.test(name)) throw wrong(place, `"${name}" is not the name of a header.`);
    if (!mayBeSent(name)) throw wrong(place, `The browser decides by itself about ${name}.`);
    if (value instanceof Cookie) return [name, { cookie: value.name }];
    if (typeof value === 'string' && /^[ -~]*$/.test(value)) return [name, value];
    throw wrong(place, `Give ${name} a text, or a cookie: cookie('session')`);
  });
  return Object.fromEntries(all);
}

/** cookie('csrf') */
function cookieFrom(node: AnyNode, [name, ...others]: Value[]): Cookie {
  if (typeof name === 'string' && /^[^\s;=]+$/.test(name) && others.length === 0) {
    return new Cookie(name);
  }
  throw wrong(node, "Write it like: headers: { 'x-csrf-token': cookie('csrf') }");
}

/** A name that can be typed without quotes, and is not taken for a flag. */
const TYPED = /^[a-z][\w-]*$/i;

function shortcutsFrom(
  site: string,
  all: Value,
  place: AnyNode,
  above: (node: AnyNode) => string,
): Shortcut[] {
  if (!(all instanceof Group)) {
    throw wrong(place, "Write it like: shortcuts: { orders: [go('/orders'), see('Total')] }");
  }
  return [...all.all].map(([name, steps]) => {
    const here = all.places.get(name) ?? place;
    if (!TYPED.test(name))
      throw wrong(here, `"${name}" is not a name to type. Use one like send-it.`);
    if (!Array.isArray(steps) || steps.length === 0) {
      throw wrong(
        here,
        `Give the steps of ${name} in a list: ${name}: [click('Send'), see('Sent')]`,
      );
    }
    const about = above(here);
    const taken = steps.map((one, at) => {
      if (!(one instanceof Step)) {
        throw wrong(here, `Number ${at + 1} in ${name} is not a step, like click('Send').`);
      }
      const { doing } = one;
      const address = 'address' in doing ? doing.address : '/';
      if (address.startsWith('https:') && !isOn(site, address)) {
        throw wrong(here, `${name} goes to ${address}, and that is not on ${site}.`);
      }
      return doing;
    });
    const unclear = unclearIn(taken);
    if (unclear) {
      throw wrong(
        here,
        `${name} reads a list for ${unclear}, so {${unclear}} could be any of them. Read one, like items[0].${unclear}.`,
      );
    }
    return { name, ...(about && { about }), steps: taken };
  });
}

/** site('linkedin.com', { everywhere: […], pages: { … }, shortcuts: { … } }) */
function siteFrom(
  node: AnyNode,
  [name, what]: Value[],
  above: (node: AnyNode) => string,
): Manifest {
  if (typeof name !== 'string') throw wrong(node, `Say which site: site('example.com', { … })`);
  const site = siteCalled(name);
  if (!(what instanceof Group)) {
    throw wrong(node, `Say what to hide: site('${name}', { everywhere: [image.hide()] })`);
  }
  const ruleFrom = (value: Value, called: string, place = node): Rule => {
    if (!(value instanceof Part)) throw wrong(place, `${called} is not something to hide. ${CAN}`);
    if (value.isDone) return value.rule;
    throw wrong(place, `${called} does not say what to do with it. End it with .hide().`);
  };
  let everywhere: Rule[] = [];
  let pages: Page[] = [];
  let shortcuts: Shortcut[] = [];
  for (const [key, value] of what.all) {
    const place = what.places.get(key) ?? node;
    if (key === 'everywhere') {
      if (!Array.isArray(value)) throw wrong(place, 'Write it like: everywhere: [image.hide()]');
      everywhere = value.map((one, at) => ruleFrom(one, `Number ${at + 1} in everywhere`, place));
    } else if (key === 'pages') {
      if (!(value instanceof Group)) {
        throw wrong(place, 'Write it like: pages: { "/in/{person}": { photo: image.hide() } }');
      }
      pages = [...value.all].map(([address, rules]) => {
        const page = value.places.get(address) ?? node;
        const problem = address.startsWith('/')
          ? problemIn(address)
          : `"${address}" is not a page. Write it like "/in/{person}".`;
        if (problem) throw wrong(page, problem);
        if (!(rules instanceof Group)) {
          throw wrong(page, `Give each thing on ${address} a name: { photo: image.hide() }`);
        }
        return {
          address,
          rules: [...rules.all].map(([called, one]) => ({
            ...ruleFrom(one, called, rules.places.get(called)),
            name: called,
          })),
        };
      });
    } else if (key === 'shortcuts') {
      shortcuts = shortcutsFrom(site, value, place, above);
    } else {
      throw wrong(place, `A site has everywhere, pages and shortcuts, and no ${key}.`);
    }
  }
  return { site, everywhere, pages, shortcuts };
}

/** The name of a site, from however someone writes it. Its "www." is only one part of it. */
export function siteCalled(name: string): string {
  const site = checkSite(name.toLowerCase());
  const all = site.replace(/^www\.(?=.+\.)/, '');
  // But there are many in gov.uk, and www.gov.uk is one of them.
  return isEnding(all) ? site : all;
}
