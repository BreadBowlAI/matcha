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

const mistake = (problem: string, node?: AnyNode) => {
  const line = node?.loc?.start.line;
  return new MatchaError('BAD_INPUT', line ? `Line ${line}: ${problem}` : problem, {
    next: 'docs automations',
  });
};

/**
 * Reads what an automation says about itself, without running it: which sites it is for, and what it has to be
 * told. What it does in there is its own affair, because it runs where it can reach nothing else.
 */
export function readAutomation(code: string): Automation {
  const { body } = parsed(code);
  const changes: { from: number; to: number; text: string }[] = [];
  let found: Omit<Automation, 'code'> | undefined;
  for (const node of body) {
    if (node.type === 'ImportDeclaration') {
      changes.push({ from: node.start, to: node.end, text: importOf(node) });
    } else if (node.type === 'ExportDefaultDeclaration') {
      const made = node.declaration;
      found = aboutIt(made as Expression);
      changes.push({ from: node.start, to: made.start, text: 'matcha.found = ' });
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
    const lines = text.slice(from, to).replaceAll(/[^\n]/g, '');
    text = text.slice(0, from) + next + lines + text.slice(to);
  }
  return text;
}

function importOf(node: Extract<AnyNode, { type: 'ImportDeclaration' }>): string {
  if (node.source.value !== 'matcha') {
    const from = JSON.stringify(node.source.value);
    throw mistake(
      `An automation can only import from 'matcha', and not from ${from}. It runs by itself, with no files and no packages.`,
      node,
    );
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
function aboutIt(node: Expression): Omit<Automation, 'code'> {
  const isCall = node.type === 'CallExpression' && nameOf(node.callee) === 'automation';
  const [sites, work, ...others] = isCall ? node.arguments : [];
  const isWork = work?.type === 'ArrowFunctionExpression' || work?.type === 'FunctionExpression';
  if (sites?.type !== 'ArrayExpression' || !isWork || others.length > 0) {
    throw mistake(`Write it like this:\n${LIKE}`, node);
  }
  const named = sites.elements.map((one) => {
    // Plain words, so that nobody has to work out where it goes.
    if (one?.type === 'Literal' && typeof one.value === 'string') return siteCalled(one.value);
    throw mistake(`Name each site in quotes: ['stripe.com', 'notion.so']`, one ?? sites);
  });
  if (named.length === 0) throw mistake('Name the sites that it is for.', sites);
  return { sites: [...new Set(named)], ...givenTo(work) };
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
