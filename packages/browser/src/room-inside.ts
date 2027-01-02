/**
 * What is around an automation in its worker. It is a text, because it goes in there as one, and whatever packs Matcha
 * must leave it as it is. It makes the words that an automation can use, and each of them is only a message to the
 * outside. Nothing here has to be safe from the code that comes after it: that could send the same messages itself.
 */
export const INSIDE = `(name, program, before) => {
  const post = postMessage.bind(globalThis);
  const waiting = new Map();
  const WORDS = 'console.log(…) to say something on the way, and on, form, parts, json, cookie and page.';
  // Which run a problem belongs to, so that one that nobody waits for ends that run and no other.
  const runOf = new WeakMap();
  let last = 0;
  let places = 0;
  const tell = (what) => post([0, JSON.stringify(what)]);
  const lineIn = (stack) => {
    // What the problem says is in there too, and that can be any length.
    for (const one of String(stack).split('\\n').filter((one) => one.length < 500)) {
      const [, at, line] = /([^\\s(]+):(\\d+):\\d+\\)?$/.exec(one) ?? [];
      if (at === name && Number(line) > before) return Number(line) - before;
    }
    return undefined;
  };
  const ask = (run, asked) => new Promise((gives, fails) => {
    const id = ++last;
    const failsWith = (problem) => {
      const error = Object.assign(new Error(problem), { line: asked.line });
      runOf.set(error, run);
      fails(error);
    };
    // It would be left out without a word, and then a form goes without it.
    let empty;
    JSON.stringify(asked.given, function (name, value) {
      if (value === undefined && !Array.isArray(this)) empty ??= name;
      return value;
    });
    if (empty !== undefined) {
      return failsWith('"' + empty + '" has no value here, it is undefined. Nothing was done. Give it one, or leave it out.');
    }
    waiting.set(id, { run, gives, fails: failsWith });
    post([id, JSON.stringify({ run, is: 'asked', asked })]);
  });
  const stop = (run, error) =>
    tell({ run, is: 'stopped', problem: textOf(error).slice(0, 2000), line: error?.line ?? lineIn(error?.stack) });
  /** Until all that it asked for has come back, also where the code has no await. */
  const allBack = async (run) => {
    const turn = () => new Promise((next) => setTimeout(next, 5));
    while ([...waiting.values()].some((one) => one.run === run)) await turn();
    // When the last one failed and nobody waits for it, that is only told right after this.
    await turn();
  };
  const textOf = (one) => typeof one === 'string' ? one : one instanceof Error ? one.message : JSON.stringify(one) ?? String(one);
  const wordsFor = (run) => {
    const on = (site) => {
      const at = places++;
      return new Proxy({}, {
        // Whoever waits for this itself gets it back as it is.
        get: (_, word) => typeof word === 'symbol' || word === 'then' ? undefined : (...given) =>
          ask(run, { run, at, site: String(site), word, given, line: lineIn(new Error().stack) }),
      });
    };
    const as = (word) => (...of) => ({ matcha: word, of });
    return { on, form: as('form'), parts: as('parts'), json: as('json'), cookie: as('cookie'), page: as('page') };
  };
  const begin = async (run, given) => {
    try {
      const needs = (names) => {
        for (const [one, line] of Object.entries(names)) {
          if (one in globalThis) continue;
          const problem = 'There is no "' + one + '" here, and no line makes it. There is all of JavaScript, ' + WORDS;
          throw Object.assign(new Error(problem), { line });
        }
      };
      const matcha = { ...wordsFor(run), automation: (_, work) => work, needs };
      const say = (...all) => tell({ run, is: 'said', text: all.map(textOf).join(' ') });
      await program(matcha, { log: say, info: say, warn: say, error: say, debug: say });
      const gave = await matcha.found(given);
      await allBack(run);
      tell({ run, is: 'gave', gave: gave ?? null });
    } catch (error) {
      stop(run, error);
    }
  };
  addEventListener('unhandledrejection', (event) => {
    event.preventDefault();
    stop(runOf.get(event.reason) ?? -1, event.reason);
  });
  addEventListener('message', ({ data: [id, ...rest] }) => {
    if (id === -1) return void begin(...rest);
    const { gives, fails } = waiting.get(id) ?? {};
    waiting.delete(id);
    const answer = JSON.parse(rest[0]);
    if ('problem' in answer) fails?.(answer.problem);
    else gives?.(answer.gives);
  });
}`;
