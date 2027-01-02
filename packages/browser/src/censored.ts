import type { PageKind } from '@matcha/blanks';
import { type Censor, censorFile, isTab, type Only, type Ruling, type Runner } from '@matcha/core';
import { pagesIn, textsAlong } from '@matcha/manifest';
import { type FromPage, finishAddress, MatchaError } from '@matcha/protocol';
import type { ChromiumRunner } from './runner.ts';

/**
 * Keeps in what the manifests hide. A page is censored where it is read, before anything else looks at
 * it. This is for all that comes another way, and it is the reason that nothing is forgotten: it goes
 * around everything that an agent can ask for.
 */
export function censored(
  runner: ChromiumRunner,
  censor: Censor,
  manifests: () => Promise<Ruling[]>,
): Runner {
  /**
   * `from` says where it comes from: tabs or addresses. It is asked before and after, because a click
   * can lead to another site. `said` is what the agent wrote for it.
   */
  const door = async <T>(
    from: (done?: T) => (string | undefined)[],
    work: () => Promise<T>,
    said = '',
  ): Promise<T> => {
    censor.follow(await manifests());
    censor.heard(said);
    const places = (done?: T) =>
      from(done).flatMap((one) => (one && isTab(one) ? runner.addressesIn(one) : (one ?? [])));
    const before = places();
    // Refuses here, and not when it is done, if nobody can tell what has to be hidden.
    censor.at(before);
    try {
      const done = await work();
      return await runner.censored(done, places(done));
    } catch (error) {
      if (!(error instanceof MatchaError)) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(await runner.censored(message, [...before, ...places()]));
      }
      const { code, message, next } = await runner.censored(
        { code: error.code, message: error.message, next: error.next },
        [...before, ...places()],
      );
      throw new MatchaError(code, message, { next, cause: error });
    }
  };
  const known = new WeakSet<Only>();
  /** What was written for this. A program can write all there is, so there it is what someone wrote for that one. */
  const wroteFor = (only: Only | undefined, text: string): string => {
    if (!only?.isStrict) return text;
    if (known.has(only)) return '';
    known.add(only);
    return only.wrote ?? '';
  };
  /** For what happens in a tab, and can lead to another one. */
  const inTab = <T>(tab: string | undefined, work: () => Promise<T>, text = '') => {
    const said = wroteFor(tab === undefined ? undefined : runner.onlyIn(tab), text);
    return door<T>((done) => [tab, (done as { tab?: string } | undefined)?.tab], work, said);
  };
  /** What was learned is kept, and not shown. */
  const besides = async <T extends { kind: PageKind } | undefined>(
    tab: string,
    work: () => Promise<T>,
  ): Promise<T> => {
    let learned: T | undefined;
    const rest = await inTab(tab, async () => {
      learned = await work();
      return learned && { ...learned, kind: undefined };
    });
    return (learned && { ...rest, kind: learned.kind }) as T;
  };

  return {
    // Each one says what it is called, or nothing, when its manifest can't be read.
    tabs: () => door(() => [], runner.tabs.bind(runner)),
    open: (url, only) =>
      door(
        (done) => (done ? [done.tab] : [finishAddress(url)]),
        () => runner.open(url, only),
        wroteFor(only, url),
      ),
    go: (tab, url) =>
      door(
        (done) =>
          done || !url || !/^\w+:/.test(finishAddress(url)) ? [tab] : [finishAddress(url)],
        () => runner.go(tab, url),
        wroteFor(runner.onlyIn(tab), url ?? ''),
      ),
    // Leaving a site is always allowed.
    back: (tab) =>
      door(
        (done) => (done ? [tab] : []),
        () => runner.back(tab),
      ),
    close: (tab) => runner.close(tab),
    look: (tab, only) => inTab(tab, () => runner.look(tab, only)),
    wait: (tab, ...args) => inTab(tab, () => runner.wait(tab, ...args)),
    settle: (tab) => inTab(tab, () => runner.settle(tab)),
    act: (tab, action, more) =>
      inTab(tab, () => runner.act(tab, action, more), 'text' in action ? action.text : ''),
    glance: (url, words) =>
      door(
        (done) => [finishAddress(url), done?.url],
        () => runner.glance(url, words),
        url,
      ),
    find: (tab, ...args) => inTab(tab, () => runner.find(tab, ...args)),
    fill: (tab, ...args) => inTab(tab, () => runner.fill(tab, ...args)),
    signIn: (secret, tab) => inTab(tab, () => runner.signIn(secret, tab)),
    signedIn: (tab, ...args) => inTab(tab, () => runner.signedIn(tab, ...args)),
    save: (tab, ref, as) => inTab(tab, () => runner.save(tab, ref, as)),
    show: (numbers) => runner.show(numbers),
    upload: (tab, ...args) => inTab(tab, () => runner.upload(tab, ...args)),
    download: async (from, how) => {
      const places = isTab(from) ? [from] : [finishAddress(from)];
      let files: FromPage[] = [];
      const rest = await door<
        Omit<Awaited<ReturnType<Runner['download']>>, 'files'> & {
          names: string[];
        }
      >(
        (done) => [...places, done?.look?.tab],
        async () => {
          const { files: all, problems, notices, ...found } = await runner.download(from, how);
          const veil = censor.at(
            places.flatMap((one) => (isTab(one) ? runner.addressesIn(one) : one)),
          );
          const checked = all.map((file) => censorFile(file, veil));
          files = checked.flatMap(({ file }) => file ?? []);
          return {
            ...found,
            names: files.map(({ name }) => name),
            problems: [...problems, ...checked.flatMap(({ problem }) => problem ?? [])],
            notices: [...notices, ...checked.flatMap(({ notice }) => notice ?? [])],
          };
        },
        isTab(from) ? '' : from,
      );
      const { names, ...found } = rest;
      return { ...found, files: files.map((file, at) => ({ ...file, name: names[at] ?? '' })) };
    },
    screenshot: async (tab, ref) => {
      let data = '';
      const seen = await inTab(tab, async () => {
        const { picture, ...rest } = await runner.screenshot(tab, ref);
        data = picture;
        return rest;
      });
      return { ...seen, picture: data };
    },
    request: (wanted) =>
      door(
        () => [finishAddress(wanted.url)],
        async () => {
          const answer = await runner.request(wanted);
          const isHidden = /^(?:image|video)\//.test(answer.type);
          return isHidden && censor.at([finishAddress(wanted.url)]).hides('image')
            ? { ...answer, body: '[hidden: image]' }
            : answer;
        },
        [wanted.url, ...wanted.headers, wanted.body].join('\n'),
      ),
    // What a page asks another host for would show on that page.
    get: (wanted, only) =>
      door(
        (done) => [wanted.address, ...pagesIn(wanted), done?.url],
        () => runner.get(wanted, only),
        wroteFor(only, [wanted.address, ...textsAlong(wanted)].join('\n')),
      ),
    send: (wanted, how, only) =>
      door(
        (done) => [wanted.address, ...pagesIn(wanted), done?.url],
        () => runner.send(wanted, how, only),
        wroteFor(only, [wanted.address, ...textsAlong(wanted)].join('\n')),
      ),
    sites: () => runner.sites(),
    html: (tab, ref) => inTab(tab, () => runner.html(tab, ref)),
    requests: (tab, find) => inTab(tab, () => runner.requests(tab, find)),
    workOut: (tab, values, seen, isSure) =>
      inTab(tab, () => runner.workOut(tab, values, seen, isSure), Object.values(values).join('\n')),
    requestOf: (tab, request) => inTab(tab, () => runner.requestOf(tab, request)),
    landed: (tab, request, words) => inTab(tab, () => runner.landed(tab, request, words)),
    read: (visit) =>
      door(
        (done) => [visit.address, done?.url],
        () => runner.read(visit),
        [visit.address, ...Object.values(visit.values)].join('\n'),
      ),
    // This gives back where things are, and not what they say.
    findAgain: (kind, names, origin) => runner.findAgain(kind, names, origin),
    // What it is told here is a guess about the page, and that is not the same as writing it.
    teach: (tab, map, told) => besides(tab, () => runner.teach(tab, map, told)),
    watch: (tab, map) => besides(tab, () => runner.watch(tab, map)),
    perform: (tab, steps) =>
      inTab(
        tab,
        () => runner.perform(tab, steps),
        steps.map((step) => ('text' in step ? step.text : '')).join('\n'),
      ),
    // Only a person who gave their password gets here, and nothing is hidden from them.
    picture: (tab) => runner.picture(tab),
    hand: (tab, input) => runner.hand(tab, input),
    stop: () => runner.stop(),
    gone: runner.gone,
  };
}
