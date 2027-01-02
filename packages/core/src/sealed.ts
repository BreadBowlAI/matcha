import { type FromPage, MatchaError } from '@matcha/protocol';
import { mayGoIn, safeFile } from './files.ts';
import { type Hidden, hide, type ToHide, textsIn } from './hide.ts';
import type { Runner } from './ports.ts';

/** Wraps a runner so nothing leaves it with a secret inside. This is the only door out. */
export function sealed(runner: Runner, toHide: () => Promise<ToHide[]>): Runner {
  const seal = async <T>(work: () => Promise<T>): Promise<Hidden<T> & { known: ToHide[] }> => {
    try {
      const result = await work();
      // After `stop`, for example. By then an only-me vault can be locked.
      if (result === undefined) return { value: result, names: [], known: [] };
      const known = await toHide();
      return { ...hide(result, known), known };
    } catch (error) {
      const known = error instanceof MatchaError;
      const message = error instanceof Error ? error.message : String(error);
      // If the vault can't be read, we can't hide anything, so say nothing about the cause.
      const list = await toHide().catch((problem) => {
        if (problem instanceof MatchaError && problem.code === 'LOCKED') throw problem;
        throw new MatchaError('INTERNAL', 'The vault could not be read.');
      });
      const safe = hide({ message, next: known ? error.next : undefined }, list).value;
      throw new MatchaError(known ? error.code : 'INTERNAL', safe.message, { next: safe.next });
    }
  };
  const door = async <T>(work: () => Promise<T>) => (await seal(work)).value;
  /** Also tells the agent which secrets were hidden. Most of them are already, when they get here. */
  const named = async <T extends { hidden: string[] }>(work: () => Promise<T>): Promise<T> => {
    const { value, names, known } = await seal(work);
    const said = textsIn(value).flatMap((text) => [...text.matchAll(/\[secret: ([^\]]+)\]/g)]);
    // A page can write anything.
    const before = said.flatMap(([, name]) => known.filter((one) => one.name === name).slice(0, 1));
    return { ...value, hidden: [...new Set([...before.map(({ name }) => name), ...names])] };
  };

  return {
    tabs: () => door(() => runner.tabs()),
    open: (...args) => named(() => runner.open(...args)),
    go: (tab, url) => named(() => runner.go(tab, url)),
    back: (tab) => named(() => runner.back(tab)),
    close: (tab) => door(() => runner.close(tab)),
    look: (...args) => named(() => runner.look(...args)),
    wait: (...args) => door(() => runner.wait(...args)),
    settle: (tab) => door(() => runner.settle(tab)),
    act: (tab, action, more) => named(() => runner.act(tab, action, more)),
    glance: (...args) => door(() => runner.glance(...args)),
    find: (...args) => door(() => runner.find(...args)),
    fill: (...args) => named(() => runner.fill(...args)),
    signIn: (secret, tab) => named(() => runner.signIn(secret, tab)),
    signedIn: (...args) => named(() => runner.signedIn(...args)),
    save: (tab, ref, as) => door(() => runner.save(tab, ref, as)),
    show: (numbers) => door(() => runner.show(numbers)),
    upload: (tab, place, files) =>
      named(async () => {
        const list = await toHide();
        for (const file of files) mayGoIn(file, list);
        return runner.upload(tab, place, files);
      }),
    // What is in a file is packed, so it is looked through by itself. The rest is like any answer.
    download: async (...args) => {
      let safe: FromPage[] = [];
      const { value, names: hidden } = await seal(async () => {
        const { files, problems, ...found } = await runner.download(...args);
        const list = await toHide();
        const checked = files.map((file) => safeFile(file, list));
        safe = checked.filter((one) => 'data' in one);
        const held = checked.filter((one) => 'problem' in one);
        return { ...found, names: safe.map(({ name }) => name), problems: [...problems, ...held] };
      });
      const { names, look, ...rest } = value;
      const files = safe.map((file, at) => ({ ...file, name: names[at] ?? '' }));
      return { ...rest, files, ...(look && { look: { ...look, hidden } }) };
    },
    // Nobody can find a secret in a picture afterwards, so the runner has covered them already.
    screenshot: async (tab, ref) => {
      let data = '';
      const { value, names } = await seal(async () => {
        const { picture, ...rest } = await runner.screenshot(tab, ref);
        data = picture;
        return rest;
      });
      const hidden = [...new Set([...value.hidden, ...names])];
      return { ...value, picture: data, hidden };
    },
    request: (wanted) => door(() => runner.request(wanted)),
    get: (...args) => door(() => runner.get(...args)),
    send: (...args) => door(() => runner.send(...args)),
    sites: () => door(() => runner.sites()),
    html: (tab, ref) => door(() => runner.html(tab, ref)),
    requests: (...args) => door(() => runner.requests(...args)),
    workOut: (...args) => door(() => runner.workOut(...args)),
    requestOf: (tab, request) => door(() => runner.requestOf(tab, request)),
    landed: (...args) => door(() => runner.landed(...args)),
    read: (visit) => door(() => runner.read(visit)),
    teach: (...args) => door(() => runner.teach(...args)),
    findAgain: (...args) => door(() => runner.findAgain(...args)),
    watch: (...args) => door(() => runner.watch(...args)),
    perform: (...args) => door(() => runner.perform(...args)),
    // The one exit that shows everything. Only a person who gave their code gets here.
    picture: (tab) => runner.picture(tab),
    hand: (tab, input) => door(() => runner.hand(tab, input)),
    stop: () => door(() => runner.stop()),
    gone: runner.gone,
  };
}
