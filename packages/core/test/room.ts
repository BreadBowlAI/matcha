import { stripTypeScriptTypes } from 'node:module';
import type { Asked, Room } from '../src/index.ts';

const AsyncFunction = (async () => {}).constructor as new (
  ...words: string[]
) => (matcha: object, console: object) => Promise<void>;

/** Runs an automation right here, with no walls around it. The real room has tests of its own. */
export const roomHere: Room = {
  plain: stripTypeScriptTypes,
  open: async (code, ask) => {
    let [runs, places] = [0, 0];
    return {
      run: async (given) => {
        const run = runs++;
        const said: string[] = [];
        const as =
          (word: string) =>
          (...of: unknown[]) => ({ matcha: word, of });
        const on = (site: string) => {
          const at = places++;
          const words =
            (word: string) =>
            async (...given: unknown[]) => {
              const asked = { run, at, site, word, given } satisfies Asked;
              return ask(JSON.parse(JSON.stringify(asked)));
            };
          return new Proxy(
            {},
            { get: (_, word) => (word === 'then' ? undefined : words(`${String(word)}`)) },
          );
        };
        const matcha: Record<string, unknown> = {
          ...{ on, automation: (_: string[], work: unknown) => work },
          ...{ form: as('form'), parts: as('parts'), json: as('json') },
          ...{ cookie: as('cookie'), page: as('page') },
        };
        try {
          await new AsyncFunction('matcha', 'console', code)(matcha, {
            log: (...all: unknown[]) => void said.push(all.join(' ')),
          });
          const work = matcha.found as (given: object) => Promise<unknown>;
          return { gave: (await work(given)) ?? null, said };
        } catch (error) {
          return { problem: (error as Error).message, said };
        }
      },
      close: async () => {},
    };
  },
};
