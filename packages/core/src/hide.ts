import { MatchaError } from '@matcha/protocol';
import type { Runner, Secret } from './ports.ts';

/** Shorter values can't be hidden safely: they would match ordinary words. */
export const SHORTEST_SECRET = 6;

/** Well-known shapes of keys that nobody has told us about. A small, careful list. */
const shapes: [label: string, pattern: RegExp][] = [
  ['AWS key id', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{40,})\b/g],
  ['Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/g],
  ['Stripe key', /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
  ['Google API key', /\bAIza[\w-]{35}/g],
  ['AI provider key', /\bsk-[\w-]{20,}/g],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*-----|$)/g],
];

export interface Hidden<T> {
  value: T;
  /** Names of what was hidden. */
  names: string[];
}

export interface ToHide {
  name: string;
  value: string;
}

/** Swaps secrets for their names, in any plain data. */
export function hide<T>(data: T, secrets: ToHide[]): Hidden<T> {
  const names = new Set<string>();
  const known = new Map<string, string>();
  for (const { name, value } of secrets) {
    if (value.length < SHORTEST_SECRET) continue;
    // The first name wins, so a vault secret keeps its own name.
    for (const form of formsOf(value)) if (!known.has(form)) known.set(form, name);
  }
  // Longest first, so a secret inside a longer one can't leave the rest showing.
  const forms = [...known.keys()].sort((a, b) => b.length - a.length);
  const exact = forms.length > 0 ? new RegExp(forms.map(literally).join('|'), 'g') : undefined;

  const text = (input: string): string => {
    let output = input;
    if (exact) {
      output = output.replace(exact, (match) => {
        const name = known.get(match) ?? 'secret';
        names.add(name);
        return `[secret: ${name}]`;
      });
    }
    for (const [label, pattern] of shapes) {
      output = output.replace(pattern, () => {
        names.add(label);
        return `[hidden: looks like a ${label}]`;
      });
    }
    return output;
  };

  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [text(key), walk(item)]),
      );
    }
    return value;
  };

  return { value: walk(data) as T, names: [...names] };
}

const literally = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The same secret, as it may appear in addresses, code, web pages and encoded data. */
function formsOf(value: string): Set<string> {
  const base64 = btoa(String.fromCharCode(...new TextEncoder().encode(value)));
  const bare = base64.replace(/=+$/, '');
  const url = encodeURIComponent(value);
  const quoted = JSON.stringify(value).slice(1, -1);
  const html = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return new Set([
    value,
    quoted,
    JSON.stringify(quoted).slice(1, -1),
    url,
    url.replaceAll('%20', '+'),
    html,
    html.replaceAll('"', '&quot;'),
    html.replaceAll('"', '&quot;').replaceAll("'", '&#39;'),
    base64,
    bare,
    bare.replaceAll('+', '-').replaceAll('/', '_'),
  ]);
}

/**
 * Wraps a runner so nothing leaves it with a secret inside. This is the only door out.
 * `extra` adds values seen in password fields.
 */
export function sealed(
  runner: Runner,
  secrets: () => Promise<Secret[]>,
  extra: () => ToHide[] = () => [],
): Runner {
  const seal = async <T>(work: () => Promise<T>): Promise<Hidden<T>> => {
    try {
      const result = await work();
      return hide(result, [...(await secrets()), ...extra()]);
    } catch (error) {
      const known = error instanceof MatchaError;
      const message = error instanceof Error ? error.message : String(error);
      // If the vault can't be read, we can't hide anything, so say nothing about the cause.
      const list = await secrets().catch(() => undefined);
      const safe = list
        ? hide(message, [...list, ...extra()]).value
        : 'The vault could not be read.';
      throw new MatchaError(known ? error.code : 'INTERNAL', safe);
    }
  };
  const door = async <T>(work: () => Promise<T>) => (await seal(work)).value;

  return {
    tabs: () => door(() => runner.tabs()),
    openTab: (url) => door(() => runner.openTab(url)),
    closeTab: (tab) => door(() => runner.closeTab(tab)),
    go: (tab, url) => door(() => runner.go(tab, url)),
    act: (tab, action) => door(() => runner.act(tab, action)),
    fill: (tab, ref, secret) => door(() => runner.fill(tab, ref, secret)),
    tryWay: (...args) => door(() => runner.tryWay(...args)),
    close: () => door(() => runner.close()),
    gone: runner.gone,
    async observe(tab) {
      const { value, names } = await seal(() => runner.observe(tab));
      return { ...value, hidden: names };
    },
  };
}
