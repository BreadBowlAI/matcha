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
import {
  type Along,
  type Asking,
  type Header,
  isNumber,
  isTooLong,
  type Lent,
  type Method,
  methods,
  pagesIn,
  type Sending,
  type Sent,
  type Way,
} from './sending.ts';
import {
  blanksOfText,
  type Doing,
  isAsking,
  type Own,
  type Shortcut,
  unclearIn,
} from './shortcuts.ts';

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

/** What stands for something of a login. */
class Mine {
  readonly what: Own | 'passkey' | 'new passkey';
  /** What the code calls it. */
  readonly said: string;
  readonly length: number | undefined;

  constructor(what: Mine['what'], said: string, length?: number) {
    this.what = what;
    this.said = said;
    this.length = length;
  }
}
const mine = ['email', 'username', 'password', 'code', 'passkey'] as const;
/** Words with one thing to call on them. */
const makers = {
  password: ['new', 'new password'],
  code: ['fromEmail', 'code from email'],
  passkey: ['new', 'new passkey'],
} as const;
type Maker = keyof typeof makers;
class Making {
  readonly name: Maker;

  constructor(name: Maker) {
    this.name = name;
  }
}

/** What a cookie holds, or what a page of the site sends itself, as something to send along. */
class Loan {
  readonly lent: Lent;

  constructor(lent: Lent) {
    this.lent = lent;
  }
}

/** Data that is written as a text. */
class Written {
  readonly way: Way;
  readonly of: Value;
  /** The page with the form that all else is from. */
  readonly rest: { page: string } | undefined;

  constructor(way: Way, of: Value, rest?: { page: string }) {
    this.way = way;
    this.of = of;
    this.rest = rest;
  }
}

/** What has to be a number when it is sent. */
class Count {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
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
  via: ["via('google.com')", ([site = '']): Doing => ({ do: 'via', site: siteCalled(site) })],
} satisfies Record<string, [example: string, make: (given: string[]) => Doing]>;
const writers = ['form', 'parts', 'json'] as const satisfies Way[];
const others = ['maybe', 'get', 'send', 'cookie', 'page', 'number', ...writers] as const;
type Word = keyof typeof verbs | (typeof others)[number];
const words = [...Object.keys(verbs), ...others] as Word[];
/** All that a get(…) or a send(…) can have in it. */
const inSteps = ['get', 'send', 'cookie', 'page', 'number', ...writers] as const;
class Verb {
  readonly name: Word;

  constructor(name: Word) {
    this.name = name;
  }
}
const GET = "get('/search.json?q={words}', { title: 'items[].title' })";
const SEND = "send('POST /api/comments', { post: 12, text: '{text}' })";
const SEND_FORM = "send('/orders/12/edit', { Status: 'Sent' })";

/** What the code can hold. Nothing else exists in there: no internet, no files, no clock. */
type Value =
  | string
  | number
  | boolean
  | null
  | Part
  | Step
  | Verb
  | Loan
  | Written
  | Count
  | Mine
  | Making
  | Value[]
  | Group
  | typeof SITE
  | typeof MY
  | Manifest;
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
const MY = Symbol('my');

/** Far more than anyone writes by hand. */
const [MOST_LETTERS, MOST_VALUES] = [50_000, 1_000];
/** One step can have a whole article in it, with each of its paragraphs as data. */
const [MOST_IN_STEP, MOST_VALUES_IN_STEP] = [1_000_000, 50_000];

const FILE = /^[\w./~-]+\.[jt]s$/;

const calls = Object.entries(makers).map(([name, [method]]) => `${name}.${method}()`);
const CAN = `It can use: site, ${things.join(', ')}, .hide(), .linksTo(), ${words.join(', ')}, ${mine.map((one) => `my.${one}`).join(', ')}, ${calls.join(', ')}.`;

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
  return inWords('A manifest needs no types of its own.', () => new Reader().read(code));
}

/**
 * Reads one get(…) or send(…) by itself. It is the same as in a manifest, so that what works here can go in one
 * as it is. But nothing has to be imported.
 */
export function readAsking(code: string, isProgram = false): Asking | Sending {
  if (code.length > MOST_IN_STEP) throw mistake('This is too long for one step.');
  const hint =
    'Is that what you typed? A terminal takes quotes away, so put "…" around the whole step.';
  return inWords(hint, () => new Reader().step(code, isProgram));
}

/** Says what is wrong with the code in a way that helps to put it right. */
function inWords<T>(hint: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof MatchaError) throw error;
    // Someone wrote thousands of brackets inside each other.
    if (error instanceof RangeError) throw mistake('This is too much inside each other.');
    if (!(error instanceof SyntaxError)) throw error;
    const { loc } = error as SyntaxError & { loc?: { line: number } };
    const what = error.message.replace(/ \(\d+:\d+\)$/, '');
    throw mistake(`${what}. ${hint}`, loc?.line);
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
  #isStep = false;
  #isProgram = false;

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

  step(code: string, isProgram: boolean): Asking | Sending {
    this.#isStep = true;
    this.#isProgram = isProgram;
    for (const name of inSteps) this.#names.set(name, new Verb(name));
    const { body } = parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
    const [node, ...others] = body;
    const isOne = node?.type === 'ExpressionStatement' && others.length === 0;
    const found = isOne ? this.#value(node.expression) : undefined;
    if (found instanceof Step && isAsking(found.doing)) return found.doing;
    throw mistake(`That has to be one step, like ${GET} or ${SEND}`);
  }

  #value(node: Expression): Value {
    const most = this.#isStep ? MOST_VALUES_IN_STEP : MOST_VALUES;
    if (++this.#count > most) throw wrong(node, 'This is too much at once.');
    switch (node.type) {
      case 'Literal':
        if (typeof node.value === 'number' || typeof node.value === 'boolean') return node.value;
        if (node.raw === 'null') return null;
        if (typeof node.value !== 'string') break;
        // From something that Matcha has shown. What it stands for is not in there.
        if (/\[(?:hidden|secret)\b[^\]]*\]/.test(node.value)) {
          throw wrong(node, `${node.value} stands for a secret, and that can't be in here.`);
        }
        return node.value;
      case 'UnaryExpression': {
        const value = node.operator === '-' ? this.#value(node.argument) : undefined;
        if (typeof value === 'number') return -value;
        break;
      }
      case 'TemplateLiteral':
        return this.#text(node.quasis, node.expressions);
      case 'Identifier': {
        const value = this.#names.get(node.name);
        if (value !== undefined) return value;
        const isLeftOut = !this.#isStep && wordFor(node.name) !== undefined;
        const why = isLeftOut
          ? `Import it first: import { ${node.name} } from 'matcha'`
          : this.#can;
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
        const of = this.#value(node.object as Expression);
        const isMethod = of instanceof Making && makers[of.name][0] === name;
        if (of instanceof Part || isMethod) throw wrong(node, `Write it with brackets: .${name}()`);
        const what = mine.find((one) => one === name);
        if (of === MY && what) return new Mine(what, `my.${what}`);
        break;
      }
    }
    throw this.#odd(node);
  }

  get #can(): string {
    return this.#isStep ? `A step can use: ${inSteps.join(', ')}.` : CAN;
  }
  #odd(node: AnyNode): MatchaError {
    return wrong(node, `${this.#isStep ? 'A step' : 'A manifest'} can't do this. ${this.#can}`);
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
      if (one.type === 'SpreadElement') throw this.#odd(one);
      return this.#value(one);
    });
    if (callee.type === 'MemberExpression' && !callee.computed) {
      const part = this.#value(callee.object as Expression);
      const name = nameOf(callee.property as Expression);
      if (part instanceof Part) return calledOn(node, part, name, given);
      if (part instanceof Making) return madeBy(node, part, name, given);
    } else if (callee.type !== 'Super') {
      const called = this.#value(callee);
      if (called === SITE) return siteFrom(node, given, (one) => this.#above(one));
      if (called instanceof Verb) {
        if (called.name === 'cookie') return cookieFrom(node, given);
        if (called.name === 'page') return pageFrom(node, given);
        if (isWriter(called.name)) return writtenFrom(node, called.name, given);
        if (called.name === 'number') return countFrom(node, given);
        if (called.name === 'get') return new Step(askingFrom(node, given, this.#isProgram));
        if (called.name === 'send') return new Step(sendingFrom(node, given, this.#isProgram));
        if (called.name === 'maybe') return new Step(maybeFrom(node, given));
        return new Step(doingFrom(node, called.name, given));
      }
    }
    throw this.#odd(node);
  }
}

const isThing = (name: string): name is Thing => things.includes(name as Thing);
const isWriter = (name: Word): name is Way => writers.includes(name as Way);
const isVerb = (name: string): name is Word => words.includes(name as Word);
const wordFor = (name: string): Value | undefined => {
  if (name === 'site') return SITE;
  if (name === 'my') return MY;
  if (Object.hasOwn(makers, name)) return new Making(name as Maker);
  if (isVerb(name)) return new Verb(name);
  return isThing(name) ? new Part({ hide: name }) : undefined;
};

const isManifest = (value: Value | undefined): value is Manifest =>
  typeof value === 'object' && value !== null && 'everywhere' in value;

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
  const [name, own] = given;
  if (own instanceof Mine && given.length === 2 && name !== undefined && isText(name)) {
    const isPasskey = own.what === 'passkey' || own.what === 'new passkey';
    if (verb === 'click' && isPasskey) {
      return { do: 'click', name, passkey: own.what === 'passkey' ? 'mine' : 'new' };
    }
    if (verb === 'fill' && own.what !== 'passkey' && own.what !== 'new passkey') {
      return { do: 'own', name, what: own.what, ...(own.length && { length: own.length }) };
    }
    const right = isPasskey ? `click('Use a passkey', ${own.said})` : `fill('…', ${own.said})`;
    throw wrong(node, `${own.said} does not go there. Write it like: ${right}`);
  }
  if (own instanceof Making) {
    const [method] = makers[own.name];
    throw wrong(node, `Say ${own.name}.${method}(), or my.${own.name} for the one of the login.`);
  }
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

/** password.new() */
function madeBy(node: AnyNode, { name }: Making, called: string, given: Value[]): Mine {
  const [method, what] = makers[name];
  const said = `${name}.${method}()`;
  if (called !== method) throw wrong(node, `There is no ${name}.${called}(), only ${said}.`);
  const [length, ...others] = given;
  if (length === undefined) return new Mine(what, said);
  const isRight = typeof length === 'number' && Number.isInteger(length);
  if (name === 'password' && others.length === 0 && isRight && length >= 8 && length <= 64) {
    return new Mine(what, said, length);
  }
  const more = name === 'password' ? ', or password.new(16) for 16 letters. It takes 8 to 64' : '';
  throw wrong(node, `Write it like: ${said}${more}.`);
}

/** maybe(fill('Code', my.code), click('Verify')) */
function maybeFrom(node: AnyNode, given: Value[]): Doing {
  const example = "maybe(fill('Code', my.code), click('Verify'))";
  const steps = given.map((one) => {
    if (one instanceof Step && !['go', 'get', 'send', 'maybe', 'via'].includes(one.doing.do)) {
      return one.doing;
    }
    throw wrong(node, `Only click, fill, press and see go in there. Write it like: ${example}`);
  });
  if (!steps[0] || !canShowUp(steps[0])) {
    throw wrong(
      node,
      `Begin with what shows up sometimes: a click, a fill or a see. Write it like: ${example}`,
    );
  }
  return { do: 'maybe', steps };
}

/** Can someone tell by looking at the page if this step is next? */
const canShowUp = ({ do: verb }: Doing) => ['click', 'set', 'own', 'see'].includes(verb);

/** It can also begin with a blank, when the site itself says where to go. */
function checkAddress(node: AnyNode, address: string, example: string): void {
  if (/^(?:\/(?!\/)|https:\/\/|\{[a-z]\w*\})/i.test(address)) return;
  throw wrong(node, `"${address}" is not an address of this site. Write it like: ${example}`);
}

/** get('/search.json?q={words}', { title: 'items[].title' }, { headers: { … } }) */
function askingFrom(
  node: AnyNode,
  [address, fields, more, ...others]: Value[],
  isProgram: boolean,
): Asking {
  if (typeof address !== 'string' || others.length > 0) throw wrong(node, `Write it like: ${GET}`);
  const [, method, to = ''] = TO.exec(address) ?? [undefined, undefined, address];
  if (method !== undefined && method !== 'POST') {
    throw wrong(node, `get(…) changes nothing, and ${method} does. Write it like: ${SEND}`);
  }
  checkAddress(node, to, GET);
  const can: More[] = ['headers', 'query', ...(method ? (['body'] as const) : [])];
  const { read: _, body, ...rest } = moreFrom(node, more, can);
  const isWhole = isProgram && (fields === undefined || fields === null);
  return {
    ...{ do: 'get', ...(method && { method }), address: to },
    ...(isWhole ? { fields: {}, isWhole } : { fields: fieldsFrom(node, fields, GET) }),
    ...rest,
    ...(body !== undefined && bodyFrom(node, body, rest.headers)),
  };
}

const TO = new RegExp(`^(${methods.join('|')}) +(\\S.*)$`);

const MORE = {
  read: "read: { id: 'id' }",
  headers: "headers: { 'x-app': 'web' }",
  query: "query: { sort: 'new' }",
  body: "body: { search: '{words}' }",
};
type More = keyof typeof MORE;

interface Rest extends Omit<Along, 'body'> {
  read: Value | undefined;
  body: Value | undefined;
}

/** What can come after the rest: { read: { id: 'id' }, headers: { 'x-app': 'web' } } */
function moreFrom(node: AnyNode, more: Value | undefined, can: More[]): Rest {
  const example = `{ ${can.map((name) => MORE[name]).join(', ')} }`;
  if (more !== undefined && !(more instanceof Group)) {
    throw wrong(node, `Only this can come after it: ${example}`);
  }
  const { all = new Map<string, Value>(), places } = more ?? {};
  const odd = [...all.keys()].find((name) => !can.some((one) => one === name));
  if (odd !== undefined) {
    throw wrong(places?.get(odd) ?? node, `There is no ${odd} here. There can be: ${example}`);
  }
  const headers = all.get('headers');
  const query = all.get('query');
  if (query !== undefined && !(query instanceof Group)) {
    throw wrong(node, `Write it like: ${MORE.query}`);
  }
  const behind = query && sentFrom(node, query);
  return {
    ...{ read: all.get('read'), body: all.get('body') },
    ...(typeof behind === 'object' && behind && 'all' in behind && { query: behind.all }),
    headers: headers === undefined ? {} : headersFrom(node, headers),
  };
}

/** { title: 'items[].title' }, or { teas: { title: 'items[].title' } } for a list with a name. */
function fieldsFrom(
  node: AnyNode,
  fields: Value | undefined,
  example: string,
  isInside = false,
): Record<string, Path> {
  if (!(fields instanceof Group) || fields.all.size === 0) {
    throw wrong(node, `Say what to read from the answer. Write it like: ${example}`);
  }
  const read = [...fields.all].flatMap(([name, where]): [string, Path][] => {
    const place = fields.places.get(name) ?? node;
    if (!/^[a-z]\w*$/i.test(name)) {
      throw wrong(place, `"${name}" is not a name for a field. Use one like title.`);
    }
    if (where instanceof Group && !isInside) {
      const its = Object.entries(fieldsFrom(place, where, example, true));
      return its.map(([field, path]) => [`${name}.${field}`, path]);
    }
    const path = typeof where === 'string' ? pathOf(where) : undefined;
    if (path) return [[name, path]];
    const said = typeof where === 'string' ? `"${where}"` : 'This';
    throw wrong(
      place,
      `${said} does not say where ${name} is. Write it like: ${name}: 'items[].${name}'. [] is all of a list, and [0] is the first.`,
    );
  });
  return Object.fromEntries(read);
}

/** send('POST /api/comments', { text: '{text}' }, { read: { id: 'id' }, headers: { … } }) */
function sendingFrom(
  node: AnyNode,
  [to, what, more, ...others]: Value[],
  isProgram: boolean,
): Sending {
  // Without a method it is a page: its form is sent, and that knows itself where it goes.
  if (
    typeof to === 'string' &&
    /^(?:\/|https?:\/\/|\{)/.test(to) &&
    what instanceof Group &&
    what.all.size > 0
  ) {
    const isRight = [...what.all.values()].flat().every(isFlat) && others.length === 0;
    if (!isRight) throw wrong(node, `To send the form of a page, write it like: ${SEND_FORM}`);
    checkAddress(node, to, SEND_FORM);
    const { read, body: _, ...rest } = moreFrom(node, more, ['read', 'headers', 'query']);
    const example = `${SEND_FORM.slice(0, -1)}, { ${MORE.read} })`;
    return {
      ...{ do: 'send', method: 'POST', address: to, isOfPage: true },
      fields: read === undefined ? {} : fieldsFrom(node, read, example),
      ...(isProgram && read === undefined && { isWhole: true }),
      ...rest,
      body: { written: 'form', of: sentFrom(node, what), rest: { page: to }, isSure: true },
    };
  }
  if (typeof to !== 'string' || others.length > 0) throw wrong(node, `Write it like: ${SEND}`);
  const [, method, address = ''] = TO.exec(to) ?? [];
  if (!method) {
    const why = /^get\b/i.test(to)
      ? `send(…) is not for asking. Write it like: ${GET}`
      : `"${to}" does not begin with ${methods.join(', ')} and then the address. Write it like: ${SEND}. Or send the form of a page: ${SEND_FORM}`;
    throw wrong(node, why);
  }
  checkAddress(node, address, SEND);
  const { read, body: _, ...rest } = moreFrom(node, more, ['read', 'headers', 'query']);
  const example = `${SEND.slice(0, -1)}, { ${MORE.read} })`;
  return {
    ...{ do: 'send', method: method as Method, address },
    fields: read === undefined ? {} : fieldsFrom(node, read, example),
    ...(isProgram && read === undefined && { isWhole: true }),
    ...rest,
    // Nothing at all, like most sites want it when something is taken away.
    ...(what !== undefined && what !== null && bodyFrom(node, what, rest.headers, isProgram)),
  };
}

function bodyFrom(
  node: AnyNode,
  what: Value,
  headers: Record<string, Header>,
  isSure = false,
): { body: Sent } {
  const way = what instanceof Written && what.way !== 'json' ? what.way : undefined;
  checkType(node, headers, way);
  // Only all of it can be in parts, or be the form of a page.
  if (what instanceof Written && way) {
    const { rest } = what;
    const its = rest && { rest, ...(isSure && { isSure }) };
    return { body: { written: way, of: sentFrom(node, what.of), ...its } };
  }
  return { body: sentFrom(node, what) };
}

/** What is said about it has to be what it is. */
function checkType(node: AnyNode, headers: Record<string, Header>, way?: Way): void {
  const type = Object.entries(headers).find(([name]) => /^content-type$/i.test(name))?.[1];
  if (type === undefined) return;
  if (way) throw wrong(node, `${way}(…) says content-type already.`);
  if (typeof type === 'string' && !/form/i.test(type)) return;
  throw wrong(
    node,
    "Write form({ text: '{text}' }) for a form, or parts({ text: '{text}' }) for multipart/form-data, and no content-type. One with files in it can't be sent like this: take steps on the page.",
  );
}

function sentFrom(node: AnyNode, value: Value, name = 'This'): Sent {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!isTooLong(value)) return value;
    throw wrong(node, `${name} has too many digits. Put them in quotes: number('…')`);
  }
  if (value instanceof Loan) return value.lent;
  if (value instanceof Count) return { number: value.text };
  if (value instanceof Written) {
    if (value.way === 'parts' || value.rest) {
      const what = value.rest ? 'A form of a page' : 'parts(…)';
      throw wrong(node, `${what} has to be all that is sent.`);
    }
    return { written: value.way, of: sentFrom(node, value.of, name) };
  }
  if (Array.isArray(value)) return value.map((one) => sentFrom(node, one, name));
  if (!(value instanceof Group)) {
    throw wrong(node, `${name} is nothing to send. Write it like: ${SEND}`);
  }
  const all = [...value.all].map(([called, one]): [string, Sent] => {
    const place = value.places.get(called) ?? node;
    if (blanksOfText(called).length > 0) throw wrong(place, `The name ${called} can't be a blank.`);
    return [called, sentFrom(place, one, called)];
  });
  return { all: Object.fromEntries(all) };
}

/** In a form, a list is there a few times. Nothing can be inside of a value. */
const isFlat = (one: Value) => !Array.isArray(one) && !(one instanceof Group);
const formLike = (way: Way) => `Write it like: ${way}({ text: '{text}', tags: ['a', 'b'] })`;
const JSON_TEXT = "Write it like: json({ id: '{id}' }), for data that a site wants as a text";

/** form({ text: '{text}' }), parts({ text: '{text}' }), json({ id: '{id}' }) */
function writtenFrom(node: AnyNode, way: Way, [of, from, ...others]: Value[]): Written {
  const right = way === 'json' ? JSON_TEXT : formLike(way);
  if (of === undefined || others.length > 0) throw wrong(node, right);
  if (way === 'json' && from === undefined) return new Written(way, of);
  if (way === 'json' || !(of instanceof Group)) throw wrong(node, right);
  const rest = from instanceof Loan && 'page' in from.lent ? from.lent : undefined;
  if (from !== undefined && !rest) {
    throw wrong(node, `Say which page has that form: ${way}({ text: '{text}' }, page('/edit'))`);
  }
  // What is more than that has to be written as a text too.
  const isRight = [...of.all.values()].flat().every(isFlat);
  if (isRight) return new Written(way, of, rest);
  throw wrong(node, 'A form has names with texts. Data goes in one like: json({ … })');
}

/** number('{count}') */
function countFrom(node: AnyNode, [text, ...others]: Value[]): Count {
  const isRight = typeof text === 'string' && (/^\{[a-z]\w*\}$/i.test(text) || isNumber(text));
  if (isRight && others.length === 0) return new Count(text);
  throw wrong(node, "Write it like: number('{count}'), for a blank that has to be a number.");
}

/** The browser decides about these by itself, so what a manifest says would be left out in silence. */
const NOT_YOURS =
  /^(?:accept-(?:charset|encoding)|access-control-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|permissions-policy|proxy-.*|referer|sec-.*|set-cookie|te|trailer|transfer-encoding|upgrade|user-agent|via)$/i;

/** Can a manifest say this header? */
export const mayBeSent = (header: string) => !NOT_YOURS.test(header);

function headersFrom(node: AnyNode, headers: Value): Record<string, Header> {
  if (!(headers instanceof Group)) {
    throw wrong(node, `Write it like: headers: { 'x-app': 'web' }`);
  }
  const all = [...headers.all].map(([name, value]): [string, Header] => {
    const place = headers.places.get(name) ?? node;
    if (!/^[\w-]+$/.test(name)) throw wrong(place, `"${name}" is not the name of a header.`);
    if (!mayBeSent(name)) throw wrong(place, `The browser decides by itself about ${name}.`);
    if (value instanceof Loan) return [name, value.lent];
    if (typeof value === 'string' && /^[ -~]*$/.test(value)) return [name, value];
    throw wrong(place, `Give ${name} a text, or a cookie: cookie('session')`);
  });
  return Object.fromEntries(all);
}

/** cookie('csrf') */
function cookieFrom(node: AnyNode, [name, ...others]: Value[]): Loan {
  if (typeof name === 'string' && /^[^\s;=]+$/.test(name) && others.length === 0) {
    return new Loan({ cookie: name });
  }
  throw wrong(node, "Write it like: headers: { 'x-csrf-token': cookie('csrf') }");
}

/** page('/search') */
function pageFrom(node: AnyNode, [address, ...others]: Value[]): Loan {
  const isPage = typeof address === 'string' && /^(?:\/(?!\/)|https:\/\/)/.test(address);
  if (isPage && others.length === 0) return new Loan({ page: address });
  throw wrong(node, "Say which page of this site sends it: { 'x-api-key': page('/search') }");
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
    const taken = stepsFrom(site, name, steps, here);
    const own = taken.flatMap(insideOf).find((one) => isOfLogin(one));
    if (own) {
      const problem = `${name} can't use something of a login. That is for signIn and signUp.`;
      throw wrong(here, problem);
    }
    const unclear = unclearIn(taken);
    if (unclear) throw wrong(here, `${name}: ${unclear}`);
    return { name, ...(about && { about }), steps: taken };
  });
}

function stepsFrom(site: string, name: string, steps: Value[], here: AnyNode): Doing[] {
  const taken = steps.map((one, at) => {
    if (!(one instanceof Step)) {
      throw wrong(here, `Number ${at + 1} in ${name} is not a step, like click('Send').`);
    }
    const { doing } = one;
    const address = 'address' in doing ? doing.address : '/';
    if (address.startsWith('https:') && !isOn(site, address) && !isLentThere(doing)) {
      const host = URL.parse(address)?.hostname;
      const more = host ? ` It can be in a manifest of its own, for ${host}.` : '';
      throw wrong(here, `${name} goes to ${address}, and that is not on ${site}.${more}`);
    }
    const lender = isAsking(doing) && pagesIn(doing).find((page) => !isHere(site, page));
    if (lender) throw wrong(here, `${lender} is no page of ${site}, so it can't lend anything.`);
    return doing;
  });
  for (const [at, { do: verb }] of taken.entries()) {
    const next = taken[at + 1];
    if (verb === 'maybe' && !(next && canShowUp(next))) {
      throw wrong(
        here,
        `After maybe(…) in ${name}, say what is there each time, like see('My orders'). Or nobody can tell when to stop waiting for it.`,
      );
    }
    if (verb === 'via' && taken[at - 1]?.do !== 'click') {
      throw wrong(here, `Put via(…) in ${name} right after the click that goes there.`);
    }
  }
  return taken;
}

/**
 * Something of it is what a page of the site sends to that host itself. So the site asks there too, and
 * nothing can go to a host that it has nothing to do with. Which host that is has to stand there.
 */
export const isLentThere = (step: Doing): boolean =>
  isAsking(step) &&
  /^https:\/\/[^/{}?#]+(?:[/?#]|$)/.test(step.address) &&
  pagesIn(step).length > 0;

const isHere = (site: string, page: string) => page.startsWith('/') || isOn(site, page);

const insideOf = (step: Doing): Doing[] => (step.do === 'maybe' ? step.steps : [step]);
const isOfLogin = (step: Doing) =>
  step.do === 'own' || step.do === 'via' || (step.do === 'click' && step.passkey !== undefined);

/** signIn: […], or signIn: { password: […], google: […] } */
function waysFrom(
  site: string,
  key: 'signIn' | 'signUp',
  all: Value,
  place: AnyNode,
  above: (node: AnyNode) => string,
): Shortcut[] {
  const example =
    key === 'signIn'
      ? "signIn: [go('/login'), fill('Email', my.email), fill('Password', my.password), click('Sign in')]"
      : "signUp: [go('/signup'), fill('Email', my.email), fill('Password', password.new()), click('Sign up')]";
  const named: [string, Value, AnyNode][] = Array.isArray(all)
    ? [['', all, place]]
    : all instanceof Group
      ? [...all.all].map(([name, steps]) => [name, steps, all.places.get(name) ?? place])
      : [];
  if (named.length === 0) throw wrong(place, `Write it like: ${example}`);
  return named.map(([name, steps, here]) => {
    const called = name ? `${name} in ${key}` : key;
    if (name && !TYPED.test(name)) {
      throw wrong(here, `"${name}" is not a name to type. Use one like email or google.`);
    }
    if (!Array.isArray(steps) || steps.length === 0) {
      throw wrong(here, `Give the steps of ${called} in a list. Write it like: ${example}`);
    }
    const taken = stepsFrom(site, called, steps, here);
    const problem = problemWith(key, taken.flatMap(insideOf));
    if (problem) throw wrong(here, `${called}: ${problem}`);
    const about = above(here);
    return { name, ...(about && { about }), steps: taken };
  });
}

function problemWith(key: 'signIn' | 'signUp', steps: Doing[]): string | undefined {
  const asks = steps.find(isAsking);
  if (asks) return `It only has steps on a page, and no ${asks.do}(…).`;
  const owns = steps.flatMap((step) => (step.do === 'own' ? step.what : []));
  if (owns.filter((what) => what === 'code from email').length > 1) {
    return 'It can ask for a code from an email only once.';
  }
  const isNew = (what: 'mine' | 'new') =>
    steps.some((step) => step.do === 'click' && step.passkey === what);
  if (key === 'signIn') {
    if (owns.includes('new password')) return 'It uses my.password. password.new() is for signUp.';
    return isNew('new') ? 'It uses my.passkey. passkey.new() is for signUp.' : undefined;
  }
  if (owns.includes('code')) return 'A new account has no my.code yet.';
  const made = owns.indexOf('new password');
  const used = owns.indexOf('password');
  if (used >= 0 && (made < 0 || used < made)) return 'Make the password first: password.new().';
  return isNew('mine') ? 'A new account has no my.passkey yet. Use passkey.new().' : undefined;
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
  const ways: Pick<Manifest, 'signIn' | 'signUp'> = { signIn: [], signUp: [] };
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
    } else if (key === 'signIn' || key === 'signUp') {
      ways[key] = waysFrom(site, key, value, place, above);
    } else {
      throw wrong(
        place,
        `A site has everywhere, pages, signIn, signUp and shortcuts, and no ${key}.`,
      );
    }
  }
  return { site, everywhere, pages, ...ways, shortcuts };
}

/** The name of a site, from however someone writes it. Its "www." is only one part of it. */
export function siteCalled(name: string): string {
  const site = checkSite(name.toLowerCase());
  const all = site.replace(/^www\.(?=.+\.)/, '');
  // But there are many in gov.uk, and www.gov.uk is one of them.
  return isEnding(all) ? site : all;
}
