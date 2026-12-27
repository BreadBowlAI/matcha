import {
  type FromPage,
  type InputOf,
  inQuotes,
  MatchaError,
  MOST_BYTES,
  type OutputOf,
} from '@matcha/protocol';
import { isRef, isTab } from './names.ts';
import type { Change, Runner } from './ports.ts';
import { checkPlace, findIt, Stuck } from './steps.ts';

/** What is asked for by name may still be on its way. */
const FIND_MS = 3_000;
/** For all of them together. Programs give up on an answer after five minutes. */
const MOST_MS = 270_000;
/** Without this much time left, another one is not even started. */
const LEAST_MS = 60_000;

const isNews = ({ lines, now, gone }: Change) =>
  lines !== undefined || now.length + gone.length > 0;

type Done = Omit<OutputOf<'download'>, 'look'> & { look?: Change | undefined; what: string };

/**
 * "matcha download": the file a tab has, or what each of these things gives when pressed, one after
 * the other. "Export" can also open the list that "As CSV" is in. What does not work is said, and the
 * others go on.
 */
export async function downloadAll(
  runner: Runner,
  { tab: where, refs, seconds }: Omit<InputOf<'download'>, 'env' | 'why'>,
): Promise<Done> {
  checkPlace(where);
  const end = Date.now() + MOST_MS;
  const files: FromPage[] = [];
  const problems: Done['problems'] = [];
  const notices: string[] = [];
  let [tab, left] = [where, MOST_BYTES];
  let look: Change | undefined;
  let help: string | undefined;
  if (refs.length > 0 && !isTab(where)) {
    const opened = await runner.open(where);
    tab = opened.tab;
    notices.push(...opened.notices, `That page is open in ${tab}.`);
  }
  for (const [at, wanted] of (refs.length > 0 ? refs : [undefined]).entries()) {
    const time = end - Date.now();
    if (wanted !== undefined && time < LEAST_MS) {
      problems.push({ name: wanted, problem: 'No time was left for this one.' });
      help ??= `download ${tab} ${isRef(wanted) ? wanted : inQuotes(wanted)}`;
      continue;
    }
    try {
      const isNamed = wanted !== undefined && !isRef(wanted);
      const ref = isNamed ? (await findIt(runner, tab, wanted, 'click', FIND_MS)).ref : wanted;
      const ms = seconds === undefined ? undefined : Math.min(seconds * 1000, time);
      // One that has a ref was there already.
      const next = refs.slice(at + 1, at + 2).find((one) => !isRef(one));
      const got = await runner.download(tab, { ref, next, ms, most: left });
      files.push(...got.files);
      left -= got.files.reduce((sum, { size }) => sum + size, 0);
      for (const { name, problem } of got.problems) {
        problems.push({ name: (name === ref && wanted) || name, problem });
      }
      notices.push(...got.notices);
      // That nothing changed says little when others were pressed too.
      if (got.look && (refs.length < 2 || isNews(got.look))) look = got.look;
      help = got.next ?? help;
    } catch (error) {
      const isKnown = error instanceof MatchaError;
      if (!isKnown && !(error instanceof Stuck)) throw error;
      const isOnlyThis = !isKnown || ['BAD_INPUT', 'REF_STALE'].includes(error.code);
      // What is here already must not get lost: some sites give a file only once.
      if (wanted === undefined || (!isOnlyThis && files.length === 0)) throw error;
      problems.push({ name: wanted, problem: error.message });
      help = (isKnown && error.next) || `look ${tab}`;
    }
  }
  const what = files.map(({ name }) => name).join(', ');
  return {
    ...{ files, problems, look, notices: [...new Set(notices)], what },
    ...(help && { next: help }),
  };
}
