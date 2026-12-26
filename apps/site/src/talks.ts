// The four things a visitor can ask on the homepage, and what really happens then. The answers are
// from 25 December 2026, a little shortened. The order went to a small test shop on our own computer.

export interface Talk {
  /** What a person says to the agent. */
  say: string;
  types: string;
  answers: string;
  big: string;
  note: string;
}

/** Stays on one line. */
const together = (words: string) => words.replaceAll(' ', '\u00a0');
const likes = (name: string, version: string, likes: string) =>
  `pub.dev/packages/${name}`.padEnd(23) +
  together(`${`version: ${version}`.padEnd(17)}likes: ${likes}`);

export const talks: Talk[] = [
  {
    say: 'Order another tin of matcha.',
    types:
      'matcha do teashop.example "Matcha tin > Add to cart" Cart "First name=Ada" "Check out" see:Total',
    answers: '# Thank you, Ada\nTotal: $38',
    big: '0.7 seconds',
    note: 'Five steps and three pages, in one command.',
  },
  {
    say: 'Which of these three do people like most?',
    types: 'matcha pub.dev/packages/{http,path,dio} version likes',
    answers: [
      likes('http', '1.7.0', '8.48k'),
      likes('path', '1.9.1', '1.74k'),
      likes('dio', '5.11.1', '8.39k'),
    ].join('\n'),
    big: '0.26 seconds',
    note: 'Three pages at once, after it had learned one page like them.',
  },
  {
    say: 'Is that Node issue closed yet?',
    types: 'matcha github.com/nodejs/node/issues/58000 title state',
    answers:
      "title: Example code in 'Understanding process.nextTick()' page have un-clear explanation for output\nstate: Closed",
    big: '0.1 seconds',
    note: 'The second time. The first time took 0.7.',
  },
  {
    say: 'Sign in to GitHub.',
    types: 'matcha sign-in github',
    answers: 'Signed in with user name and password.',
    big: 'No password shown',
    note: 'Matcha typed it. The agent only got this line.',
  },
];
