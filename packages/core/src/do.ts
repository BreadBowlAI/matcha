import { blanksOf, type Doing, isAsking, isItsOwn, isLentThere, unclearIn } from '@matcha/manifest';
import { finishAddress, type InputOf, MatchaError, type OutputOf, siteOf } from '@matcha/protocol';
import { isTab } from './names.ts';
import type { Runner } from './ports.ts';
import { addressOf, putsIn } from './shortcuts.ts';
import { checkPlace, type Read, readSteps, type Step, type Taking, take } from './steps.ts';

/** "matcha do": a whole form, or a whole order, in one command. */
export async function doSteps(
  runner: Runner,
  {
    tab,
    steps: words,
    files,
    ...how
  }: Omit<InputOf<'do'>, 'env' | 'why' | 'each' | 'rows' | 'new' | 'want'>,
): Promise<OutputOf<'do'> & { what: string }> {
  const steps = readSteps(words, files);
  checkPlace(tab);
  const asks = steps.filter(isAsking);
  const missing = blanksOf({ steps: asks }).map((name) => `{${name}}`);
  if (missing.length > 0) {
    const problem = `Nothing says what goes in ${missing.join(' and ')}. Only for this one? Then write it there. For many, give a table that has it: --each rows.csv`;
    throw new MatchaError('BAD_INPUT', problem, { next: 'docs many' });
  }
  const puts = asks.length > 0 && putsFor(steps, isTab(tab) ? await addressOf(runner, tab) : tab);
  const done = await take(runner, { tab, steps, ...puts, ...how });
  return { ...done, what: done.did.join(', ') };
}

/**
 * For steps with a get(…) or a send(…) among them. They are a shortcut that nobody gave a name: what one of them
 * reads can go in the blanks of the next ones, and what is asked is asked at the site of this page.
 */
export function putsFor(
  steps: Step[],
  url: string,
  values: Record<string, string> = {},
): Required<Pick<Taking<Step>, 'fill' | 'ready'>> {
  const { origin, host } = new URL(finishAddress(url));
  if (!host) {
    const problem =
      'This tab has no page of a site yet, and a get(…) or a send(…) goes to one. Give the address of the site, and not the tab.';
    throw new MatchaError('BAD_INPUT', problem);
  }
  const site = siteOf(host);
  const all = steps.filter((step): step is Doing => step.do !== 'give' && step.do !== 'drag');
  const unclear = unclearIn(all);
  if (unclear) throw new MatchaError('BAD_INPUT', unclear, { next: 'docs data' });
  for (const step of all.filter(isAsking)) {
    const { address } = step;
    // Where a blank is, only the step itself can say where it goes.
    if (!/^https:\/\/[^{/?#]+(?:[/?#]|$)/.test(address)) continue;
    if (isItsOwn(site, address) || isLentThere(step)) continue;
    const problem = `${address} is not on ${site}, and this page is. Begin with a page of that other site. Or does a page here send something there itself? Then say which one, with page('/…').`;
    throw new MatchaError('BAD_INPUT', problem, { next: 'docs data' });
  }
  const whole = (address: string) => {
    if (address.startsWith('//')) return `https:${address}`;
    return address.startsWith('/') ? origin + address : address;
  };
  const puts = putsIn({ site, values, whole, goesAnywhere: true });
  const only = (put: (step: Doing, read: Read) => Doing) => (step: Step, read: Read) =>
    step.do === 'give' || step.do === 'drag' ? step : put(step, read);
  return { fill: only(puts.fill), ready: only(puts.ready) };
}
