/** As many as a person might open in tabs. More would be rude to a site, and is rarely faster. */
const MOST_ON_ONE_SITE = 4;
const MOST = 8;

/** Works on several things at once, but on only a few of the same site. Answers in order. */
export async function sideBySide<T, R>(
  items: T[],
  siteOf: (item: T) => string,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const waiting = [...items.entries()];
  const busy = new Map<string, number>();
  const done: R[] = [];
  const worker = async (): Promise<void> => {
    for (;;) {
      // When nothing may start now, whoever finishes takes the rest.
      const at = waiting.findIndex(([, one]) => (busy.get(siteOf(one)) ?? 0) < MOST_ON_ONE_SITE);
      const [next] = at < 0 ? [] : waiting.splice(at, 1);
      if (!next) return;
      const [index, item] = next;
      const site = siteOf(item);
      busy.set(site, (busy.get(site) ?? 0) + 1);
      try {
        done[index] = await work(item);
      } catch (error) {
        waiting.length = 0;
        throw error;
      } finally {
        busy.set(site, (busy.get(site) ?? 1) - 1);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MOST, items.length) }, worker));
  return done;
}
