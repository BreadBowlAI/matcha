import { lettersIn, type NewKey, type ToHide } from '@matcha/core';

/** A secret that a site showed, and where that was. */
export interface Shown extends NewKey {
  /** The address of its own page first, and then of those around it. Empty when nobody can tell. */
  from: string[];
}

interface Numbered extends Shown {
  /** Like h1. */
  name: string;
}

/** The oldest go first. */
const MOST = 1000;

/**
 * Secrets that nobody gave a name yet. Each has a number, so that an agent can save one that it never
 * saw. From then on it stays hidden, wherever it shows.
 */
export class Unnamed {
  readonly #all = new Map<string, Numbered>();
  readonly #next: () => string;

  constructor(next: () => string) {
    this.#next = next;
  }

  /** The same secret keeps its number, and belongs to the site that showed it first. */
  add(shown: Shown): { number: string; isNew: boolean } {
    const { value, from, isCalled, isSure } = shown;
    const known = this.#all.get(value);
    if (known) {
      if (known.from.length === 0) known.from = from;
      if (!isCalled) known.isCalled = false;
      if (isSure) known.isSure = true;
      return { number: known.name, isNew: false };
    }
    const name = this.#next();
    this.#all.set(value, { ...shown, name });
    const [oldest] = this.#all.keys();
    if (this.#all.size > MOST && oldest !== undefined) this.#all.delete(oldest);
    return { number: name, isNew: true };
  }

  get size(): number {
    return this.#all.size;
  }

  has(value: string): boolean {
    return this.#all.has(value);
  }

  find(name: string): Numbered | undefined {
    return [...this.#all.values()].find((one) => one.name === name);
  }

  /** The vault has it now, or it was only an id. */
  forget(value: string): void {
    this.#all.delete(value);
  }

  /** What to show in the place of a value. */
  readonly say = (value: string): string => {
    const { name, what } = this.#all.get(value) ?? { name: '', what: lettersIn(value) };
    return `[hidden${name && ` ${name}`}: ${what}]`;
  };

  toHide(): ToHide[] {
    return [...this.#all.values()].flatMap(({ name, value, isCalled }) =>
      isCalled ? [] : [{ name, value, shown: this.say(value) }],
    );
  }
}
