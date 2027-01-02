import { MatchaError } from '@matcha/protocol';
import { type AnyNode, type Expression, type Function as Func, type Pattern, parse } from 'acorn';
import { siteCalled } from './read.ts';

/** A program for what takes more than steps: it can look, and then decide. */
export interface Automation {
  /** It can go to these, and nowhere else. They stand at its top, so that whoever reads it sees them. */
  sites: string[];
  /** What it has to be told. `isNeeded` is false for one that has a value of its own. */
  blanks: { name: string; isNeeded: boolean }[];
  /** It takes what it is given as a whole, so nobody can tell what belongs in there. */
  takesAll: boolean;
  /** The code to run. It is a function body that has `matcha`, and each line is where it was. */
  code: string;
}

/** What an automation can import. All else that a step can be is something of a site. */
const WORDS = ['automation', 'on', 'form', 'parts', 'json', 'cookie', 'page'];
const LIKE = `import { automation, on } from 'matcha';

export default automation(['shop.example.com'], async ({ month }) => {
  const shop = on('shop.example.com');
  …
});`;

const mistake = (problem: string, node?: AnyNode, line = node?.loc?.start.line) =>
  new MatchaError('BAD_INPUT', line ? `Line ${line}: ${problem}` : problem, {
    next: 'docs automations',
  });
const notThere = (from: string) =>
  `An automation can only import from 'matcha', and not from ${JSON.stringify(from)}. It runs by itself, with no files and no packages.`;

/** What is meant to be kept says what it is. */
const isFramed = (code: string) => /^\s*export\b/m.test(code);
const OWN_IMPORT = /^[ \t]*import\s*\{[\w\s,]*\}\s*from\s*(['"])matcha\1;?/gm;
const OTHER_IMPORT = /^[ \t]*import\b[^'"]*(['"])(.*?)\1/m;
const linesOf = (text: string) => text.replaceAll(/[^\n]/g, '');

/**
 * What someone only needs now is just its lines. So this puts around them what a file has, and each line stays where
 * it is. `isBare` is for `readAutomation`: such a program has no list of sites at its top.
 */
export function framed(code: string): { code: string; isBare: boolean } {
  if (isFramed(code)) return { code, isBare: false };
  const lines = code.replaceAll(OWN_IMPORT, linesOf);
  const other = OTHER_IMPORT.exec(lines);
  if (other) {
    const [, , from = ''] = other;
    const why =
      from === 'matcha' ? 'Leave out the import. All words are there already.' : notThere(from);
    throw mistake(why, undefined, linesOf(lines.slice(0, other.index)).length + 1);
  }
  const before = `import { ${WORDS.join(', ')} } from 'matcha'; export default automation([], async () => {`;
  return { code: `${before} ${lines}\n});`, isBare: true };
}

/**
 * Reads what an automation says about itself, without running it: which sites it is for, and what it has to be
 * told. What it does in there is its own affair, because it runs where it can reach nothing else.
 */
export function readAutomation(code: string, isBare = false): Automation {
  const { body } = parsed(code);
  const changes: { from: number; to: number; text: string }[] = [];
  let found: Omit<Automation, 'code'> | undefined;
  for (const node of body) {
    if (node.type === 'ImportDeclaration') {
      changes.push({ from: node.start, to: node.end, text: importOf(node) });
    } else if (node.type === 'ExportDefaultDeclaration') {
      const made = node.declaration;
      found = aboutIt(made as Expression, isBare);
      const needs = JSON.stringify(namesNeeded(body));
      changes.push({
        ...{ from: node.start, to: made.start, text: `matcha.needs(${needs}); matcha.found = ` },
      });
    } else if (/^Export/.test(node.type)) {
      throw mistake('An automation has only one export: export default automation(…)', node);
    }
  }
  if (!found) throw mistake(`It has to end with export default automation(…). Like this:\n${LIKE}`);
  return { ...found, code: changed(code, changes) };
}

function parsed(code: string) {
  try {
    return parse(code, {
      ...{ ecmaVersion: 'latest', sourceType: 'module', locations: true },
      allowAwaitOutsideFunction: true,
    });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const { loc } = error as SyntaxError & { loc?: { line: number } };
    const what = error.message.replace(/ \(\d+:\d+\)$/, '');
    throw mistake(`${loc ? `Line ${loc.line}: ` : ''}${what}.`);
  }
}

/** Nothing of it may go to another line, or nobody finds the line that an error names. */
function changed(code: string, changes: { from: number; to: number; text: string }[]): string {
  let text = code;
  for (const { from, to, text: next } of changes.toReversed()) {
    text = text.slice(0, from) + next + linesOf(text.slice(from, to)) + text.slice(to);
  }
  return text;
}

function importOf(node: Extract<AnyNode, { type: 'ImportDeclaration' }>): string {
  if (node.source.value !== 'matcha') {
    throw mistake(notThere(String(node.source.value)), node);
  }
  const names = node.specifiers.map((one) => {
    const name = one.type === 'ImportSpecifier' ? nameOf(one.imported) : '*';
    if (WORDS.includes(name)) return `${name}: ${one.local.name}`;
    const isOfSite = ['go', 'click', 'fill', 'press', 'see', 'get', 'send'].includes(name);
    const why = isOfSite
      ? `Say on which site: on('shop.example.com').${name}(…)`
      : `There is ${WORDS.join(', ')}.`;
    throw mistake(`An automation can't import ${name}. ${why}`, one);
  });
  return `const { ${names.join(', ')} } = matcha;`;
}

const nameOf = (node: Expression | Pattern | AnyNode): string =>
  node.type === 'Identifier' ? node.name : node.type === 'Literal' ? String(node.value) : '';

/** automation(['stripe.com', 'notion.so'], async ({ month }) => { … }) */
function aboutIt(node: Expression, isBare: boolean): Omit<Automation, 'code'> {
  const isCall = node.type === 'CallExpression' && nameOf(node.callee) === 'automation';
  const [sites, work, ...others] = isCall ? node.arguments : [];
  const isWork = work?.type === 'ArrowFunctionExpression' || work?.type === 'FunctionExpression';
  if (sites?.type !== 'ArrayExpression' || !isWork || others.length > 0) {
    throw mistake(`Write it like this:\n${LIKE}`, node);
  }
  if (isBare) return { sites: sitesUsed(work as AnyNode), ...givenTo(work) };
  const named = sites.elements.map((one) => {
    // Plain words, so that nobody has to work out where it goes.
    if (one?.type === 'Literal' && typeof one.value === 'string') return siteCalled(one.value);
    throw mistake(`Name each site in quotes: ['stripe.com', 'notion.so']`, one ?? sites);
  });
  if (named.length === 0) throw mistake('Name the sites that it is for.', sites);
  return { sites: [...new Set(named)], ...givenTo(work) };
}

/**
 * Each `on('shop.example.com')` in there. What a page says must never decide where a program goes, so a name that is
 * only known while it runs is none.
 */
function sitesUsed(work: AnyNode): string[] {
  const named = new Map<string, Expression>();
  const used: Expression[] = [];
  for (const node of nodesIn(work)) {
    if (node.type === 'VariableDeclaration' && node.kind === 'const') {
      for (const { id, init } of node.declarations) if (init) named.set(nameOf(id), init);
    }
    if (node.type !== 'CallExpression' || nameOf(node.callee) !== 'on') continue;
    const [site] = node.arguments;
    used.push(site && site.type !== 'SpreadElement' ? site : node);
  }
  if (used.length === 0) {
    throw mistake(`It says no site. Begin with one: const shop = on('shop.example.com');`);
  }
  const sites = used.map((one) => {
    const text = textIn(one.type === 'Identifier' ? named.get(one.name) : one);
    if (text !== undefined) return siteCalled(text);
    throw mistake(`Say the site in quotes, like on('shop.example.com').`, one);
  });
  return [...new Set(sites)];
}

const textIn = (node: Expression | undefined): string | undefined => {
  if (node?.type === 'Literal') return String(node.value);
  const isPlain = node?.type === 'TemplateLiteral' && node.expressions.length === 0;
  return isPlain ? (node.quasis[0]?.value.cooked ?? undefined) : undefined;
};

/** All that it is made of. Not one inside the other, because code can go very deep. */
function nodesIn(start: AnyNode): AnyNode[] {
  const all: AnyNode[] = [start];
  for (const node of all) {
    for (const part of Object.values(node).flat()) {
      if (typeof part === 'object' && part !== null && typeof part.type === 'string')
        all.push(part);
    }
  }
  return all;
}

/** What a pattern like { id, of: [first], ...others } makes. */
const madeBy = (node: AnyNode | null | undefined): string[] =>
  !node
    ? []
    : node.type === 'Identifier'
      ? [node.name]
      : node.type === 'ObjectPattern'
        ? node.properties.flatMap((one) => madeBy(one.type === 'Property' ? one.value : one))
        : node.type === 'ArrayPattern'
          ? node.elements.flatMap(madeBy)
          : node.type === 'AssignmentPattern'
            ? madeBy(node.left)
            : node.type === 'RestElement'
              ? madeBy(node.argument)
              : [];

/**
 * Names that the code uses and nowhere makes, and the first line of each. JavaScript has most of them, and only where it
 * runs someone knows if it has all: one that is not there would end it in the middle of its work.
 */
function namesNeeded(body: AnyNode[]): Record<string, number> {
  const all = body.flatMap(nodesIn);
  const made = new Set(['arguments']);
  const aside = new Set<AnyNode>();
  for (const node of all) {
    if (node.type === 'VariableDeclarator') for (const name of madeBy(node.id)) made.add(name);
    if (/^(?:Function|ArrowFunction|Class)/.test(node.type)) {
      const { id, params = [] } = node as Partial<Func>;
      for (const name of [id, ...params].flatMap(madeBy)) made.add(name);
    }
    if (node.type === 'CatchClause') for (const name of madeBy(node.param)) made.add(name);
    if (node.type === 'ImportSpecifier') {
      made.add(node.local.name);
      aside.add(node.imported);
    }
    // These are no names of their own.
    if (node.type === 'MemberExpression' && !node.computed) aside.add(node.property);
    if ('key' in node && 'computed' in node && !node.computed) aside.add(node.key as AnyNode);
    if ('label' in node && node.label) aside.add(node.label);
    if (node.type === 'MetaProperty') aside.add(node.meta).add(node.property);
    if (node.type === 'UnaryExpression' && node.operator === 'typeof') aside.add(node.argument);
  }
  const needed: Record<string, number> = {};
  for (const node of all) {
    if (node.type !== 'Identifier' || aside.has(node) || made.has(node.name)) continue;
    const line = node.loc?.start.line ?? 0;
    needed[node.name] = Math.min(needed[node.name] ?? line, line);
  }
  return needed;
}

function givenTo({ params: [first] }: Func): Pick<Automation, 'blanks' | 'takesAll'> {
  if (!first) return { blanks: [], takesAll: false };
  const pattern = first.type === 'AssignmentPattern' ? first.left : first;
  if (pattern.type !== 'ObjectPattern') return { blanks: [], takesAll: true };
  const blanks = pattern.properties.flatMap((one) =>
    one.type === 'RestElement'
      ? []
      : [{ name: nameOf(one.key), isNeeded: one.value.type !== 'AssignmentPattern' }],
  );
  return { blanks, takesAll: pattern.properties.some(({ type }) => type === 'RestElement') };
}
