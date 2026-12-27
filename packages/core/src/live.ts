import { MatchaError } from '@matcha/protocol';
import type { Environment, Lent, Runner, RunnerHost } from './ports.ts';

interface Options {
  environment: Environment;
  host: RunnerHost;
  /** What each browser of this environment starts with. */
  given: Omit<Parameters<RunnerHost['start']>[0], 'environment' | 'window'>;
  /** Runs once, when it has no browser any more, for any reason. */
  over: () => Promise<void>;
}

/**
 * An environment that is open. Its browser can change meanwhile: to one with a window, or to an ordinary
 * one that a person has for themselves.
 */
export class Live {
  readonly environment: Environment;
  readonly #options: Options;
  #now: Runner | undefined;
  #lent: Lent | undefined;
  /** One change at a time. Who needs the browser waits for it. */
  #changing: Promise<void> = Promise.resolve();
  #ended: Promise<void> | undefined;

  constructor(options: Options) {
    this.#options = options;
    this.environment = options.environment;
  }

  static async start(options: Options): Promise<Live> {
    const live = new Live(options);
    await live.#begin();
    return live;
  }

  /** Nothing while a person has it. */
  async runner(): Promise<Runner | undefined> {
    await this.#changing.catch(() => {});
    return this.#now;
  }

  get isLent(): boolean {
    return this.#lent !== undefined;
  }

  /** The same tabs and logins, with a window or without. */
  show(window: boolean): Promise<void> {
    return this.#change(async () => {
      if (window && !this.#options.host.lend) throw noScreen();
      const before = this.#now;
      if (!before) return;
      this.#now = undefined;
      await before.stop();
      await this.#begin(window).catch(async (error) => {
        await this.#again(!window);
        throw error;
      });
    });
  }

  /** Lets a person have it in an ordinary window, until they are done or close that. */
  lend(tab: string | undefined): Promise<void> {
    return this.#change(async () => {
      const { host } = this.#options;
      if (!host.lend) throw noScreen();
      const before = this.#now;
      if (!before) return;
      this.#now = undefined;
      const lent = await host.lend(before, tab).catch(async (error) => {
        await this.#again();
        throw error;
      });
      this.#lent = lent;
      lent.closed.then(() => this.takeBack()).catch(() => {});
    });
  }

  takeBack(): Promise<void> {
    return this.#change(async () => {
      if (!this.#lent) return;
      await this.#lent.close();
      this.#lent = undefined;
      await this.#again();
    });
  }

  stop(): Promise<void> {
    return this.#change(async () => {
      await this.#lent?.close();
      this.#lent = undefined;
      await this.#now?.stop();
      await this.#end();
    });
  }

  #change(work: () => Promise<void>): Promise<void> {
    this.#changing = this.#changing.catch(() => {}).then(work);
    return this.#changing;
  }

  async #begin(window?: boolean): Promise<void> {
    const { host, given, environment } = this.#options;
    const runner = await host.start({ ...given, environment, window });
    this.#now = runner;
    // Another one may have its place by then.
    void runner.gone.then(() => (this.#now === runner ? this.#end() : undefined));
  }

  /** The one before is gone, so without this one there is none. */
  #again(window?: boolean): Promise<void> {
    return this.#begin(window).catch(async (error) => {
      await this.#end();
      throw error;
    });
  }

  #end(): Promise<void> {
    this.#now = undefined;
    this.#ended ??= this.#options.over();
    return this.#ended;
  }
}

const noScreen = () =>
  new MatchaError(
    'NOT_SUPPORTED',
    'Matcha sees no screen here, so there is no place for a window. Is there one? Then it was started from somewhere else: type "matcha stop", and the next command on that screen starts it there.',
  );
