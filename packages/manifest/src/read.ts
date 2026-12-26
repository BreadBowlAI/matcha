import { checkSites, isSharedSuffix, MatchaError, type Thing, things } from '@matcha/protocol';
import { type AnyNode, type Expression, type Pattern, parse } from 'acorn';
import { type Manifest, type Page, problemIn, type Rule } from './manifest.ts';

/** What stands for a part of a page, before and after it says what to do with it. */
class Part {
  readonly rule: Rule;
  readonly isDone: boolean;

  constructor(rule: Rule, isDone = false) {
    this.rule = rule;
    this.isDone = isDone;
  }
}

/** What the code can hold. Nothing else exists in there: no internet, no files, no clock. */
type Value = string | Part | Value[] | Group | typeof SITE | Manifest;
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

const CAN = `It can use: site, ${things.join(', ')}, .hide() and .linksTo().`;

/**
 * Reads a manifest. It looks like code, and so an editor can help to write it, but nobody runs it: this
 * goes through it and works out the few things that a manifest can say. All others are a mistake. So one
 * from a stranger can do no more than hide something.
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
  #count = 0;

  read(code: string): Manifest {
    const { body } = parse(code, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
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
        if (typeof node.value === 'string') return node.value;
        break;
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
    const given = node.arguments.map((one) => {
      if (one.type === 'SpreadElement') throw wrong(one, `A manifest can't do this. ${CAN}`);
      return this.#value(one);
    });
    if (callee.type === 'MemberExpression' && !callee.computed) {
      const part = this.#value(callee.object as Expression);
      const name = nameOf(callee.property as Expression);
      if (part instanceof Part) return calledOn(node, part, name, given);
    } else if (callee.type !== 'Super' && this.#value(callee) === SITE) {
      return siteFrom(node, given);
    }
    throw wrong(node, `A manifest can't do this. ${CAN}`);
  }
}

const isThing = (name: string): name is Thing => things.includes(name as Thing);
const wordFor = (name: string): Value | undefined =>
  name === 'site' ? SITE : isThing(name) ? new Part({ hide: name }) : undefined;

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

/** site('linkedin.com', { everywhere: […], pages: { … } }) */
function siteFrom(node: AnyNode, [name, what]: Value[]): Manifest {
  if (typeof name !== 'string') throw wrong(node, `Say which site: site('example.com', { … })`);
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
    } else {
      throw wrong(place, `A site has everywhere and pages, and no ${key}.`);
    }
  }
  return { site: siteCalled(name), everywhere, pages };
}

/** The name of a site, from however someone writes it. Its "www." is only one part of it. */
export function siteCalled(name: string): string {
  const [site = name] = checkSites([name.toLowerCase()]);
  const all = site.replace(/^www\.(?=.+\.)/, '');
  // But there are many in gov.uk, and www.gov.uk is one of them.
  return isSharedSuffix(all) ? site : all;
}
