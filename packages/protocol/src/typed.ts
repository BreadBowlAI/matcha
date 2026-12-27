/** A terminal takes these for themselves, wherever they are. */
const PLAIN = /^(?!~)[\w./:@%+,=~-]+$/;
/** In double quotes a terminal still changes these: "$20" becomes "0", and "$(…)" runs. */
const CHANGED = /["\\$`!]/;

const inSingle = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** A text that someone can put in a command, and that arrives as it is. A site may have picked it. */
export const inQuotes = (text: string) => (CHANGED.test(text) ? inSingle(text) : `"${text}"`);

/** The same, with quotes only when it needs them. */
export const typed = (word: string) => (PLAIN.test(word) ? word : inQuotes(word));

export const typedAddress = (address: string) =>
  PLAIN.test(address) ? address : inSingle(address);

/** What is in double quotes in a command, in others when a terminal would change it. */
export const requoted = (word: string) =>
  word.replace(/^([\w-]+=)?"([^"]*)"$/, (all, name = '', text: string) =>
    CHANGED.test(text) ? name + inSingle(text) : all,
  );
