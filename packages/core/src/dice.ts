/**
 * Was this made by people, like "react-hook-form", or rolled with dice, like a key? People write letters
 * that often follow each other, and dice don't care. So this counts how many bits it takes to write
 * something down as a name, and how many as dice. What is shorter as dice is a key.
 *
 * Counted in the names of 41,000 public packages, projects and models, and in names in code. Each sign is
 * a number of half bits, in base 36: the less there are, the more often people write that.
 */
const KINDS = ['149', '08e', '13c', '551'].map(bitsOf);
/** One row for what a word begins with, and then what comes after "a", after "b", and so on. */
const LETTERS = [
  '7878999a8cca8ba7d98adbdfhf',
  'ga89he9h8kc787h9k775bdcebe',
  '6dde6fdg79g6cf5ek89d7gjhbk',
  '7ice6gi6an87fh5dm8a7ahjjdl',
  '6aca4cef6babdc8cjaacafggdk',
  '9c88bbegdif996dad567fbd9dk',
  '6idg78ii5jh6df6dm7b98jgibk',
  '9dbe4d8a7kj8ba7ah8ac8ihlei',
  '5gde4eie6igdbf5efac79igjbi',
  '9b89abaihke8946bha77hbkejc',
  '4g8f5kgh8higgh9bfg4d8g9hij',
  '7eba3bcc5ifadc9bia8bafeidk',
  '6dbb5egi5lf7ch6cnf998djhbm',
  '5ade4edi7kfa9e77headaiijbn',
  '8e887b6f8gddeb8dje75caifej',
  'cb98gcbgdgb984a8k5a99baegi',
  '6ged5gfa9jg8fh7am6a8agii6o',
  'ahhdgiiiamj6gjheieeb2j4iji',
  '6dab4cbh7kbcbb7dka88adhkak',
  '9f9a6df97hcccd88dd75agegbk',
  '7fbd5dg85khdcf7bj789agfi9l',
  '9aa879ag9hf786f9l677hhlehi',
  '5fde3eei4jiceh8eideediijgm',
  '6fdf4dha6idbe96dga6bejfhhl',
  '9d8c8dfe8gf9b9c5jcb3dfgeak',
  '8baaaccdbfe89885gb76bebggf',
  '6gdd3ega8ffcee7giece5iheab',
].map(bitsOf);

function bitsOf(row: string): number[] {
  return Array.from(row, (sign) => Number.parseInt(sign, 36) / 2);
}

/** What keys are made of, and how many bits each sign of them has. */
const DICE = [/[\da-f]/, /[\dA-F]/, /[\da-z]/, /[\dA-Z]/, /[\dA-Za-z]/].map((has, at) => ({
  has,
  bits: Math.log2([16, 16, 36, 36, 62][at] ?? 1),
}));
const DIGIT = Math.log2(10);

/** Shorter parts are no proof of anything: names are full of "v2", "x64" and "8B". */
const SHORTEST = 4;
/** People put things together with a "-" or a "/". So each one is a bit less like a key. */
const GAP = 3;
/** So many bits less as dice than as a name, or it can be chance. */
const ENOUGH = 15;

/** How many bits it takes to write each letter down as a part of a name. */
function asName(word: string): number[] {
  let [kind, before] = [0, 0];
  return Array.from(word, (sign) => {
    const now = /[a-z]/.test(sign) ? 1 : /[A-Z]/.test(sign) ? 2 : 3;
    const letter = now === 3 ? 0 : sign.toLowerCase().charCodeAt(0) - 96;
    const which = letter ? LETTERS[before]?.[letter - 1] : DIGIT;
    const bits = (KINDS[kind]?.[now - 1] ?? 0) + (which ?? 0);
    [kind, before] = [now, letter];
    return bits;
  });
}

/** Is there a part in here that nobody would have written? */
export function isRolled(text: string): boolean {
  const parts = text.split(/[^A-Za-z\d]+/).map((part) => ({ part, bits: asName(part) }));
  return DICE.some((dice) => {
    let less = 0;
    return parts.some(({ part, bits }) => {
      less = Math.max(0, less - GAP);
      if (part.length < SHORTEST) return false;
      return bits.some((as, at) => {
        less = dice.has.test(part[at] ?? '') ? Math.max(0, less + as - dice.bits) : 0;
        return less >= ENOUGH;
      });
    });
  });
}
