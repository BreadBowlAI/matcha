import type { Environment, Lent, Runner, RunnerHost } from './ports.ts';

interface Options {
  environment: Environment;
  host: RunnerHost;
  /** What each browser of this environment starts with. */
  given: Omit<Parameters<RunnerHost['start']>[0], 'environment'>;
  /** Runs once, when it has no browser any more, for any reason. */
  over: () => Promise<void>;
}

/**
 * An environment that is open. Either the agent has its browser, or a person has it in a window of their own.
 */
export class Live {
  readonly environment: Environment;
  readonly #options: Options;
  #now: Runner | undefined;
  #lent: Lent | undefined;
  /** One change at a time. Who needs the browser waits for it, and it never fails. */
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

  /** Nothing while a person has it. Starts it when nobody needed it since then. */
  async runner(): Promise<Runner | undefined> {
    if (await this.now()) return this.#now;
    await this.#change(async () => {
      if (!this.#now && !this.#lent && !this.#ended) await this.#again();
    });
    return this.#now;
  }

  /** The one that runs, if there is one. */
  async now(): Promise<Runner | undefined> {
    await this.#changing;
    return this.#now;
  }

  get isLent(): boolean {
    return this.#lent !== undefined;
  }

  /**
   * Lets a person have it in an ordinary window. `left` is called when they close that. The agent's own starts
   * when it needs one: on a Mac it would look as if theirs never went away. False where there is no screen.
   */
  lend(tab: string | undefined, left: () => void): Promise<boolean> {
    return this.#change(async () => {
      const { host } = this.#options;
      if (!host.lend || this.#lent) return false;
      if (!this.#now) await this.#again();
      const before = this.#now;
      if (!before) return false;
      this.#now = undefined;
      const lent = await host.lend(before, tab).catch(async (error) => {
        await this.#again();
        throw error;
      });
      this.#lent = lent;
      void lent.closed.then(() => {
        // Closed by Matcha, and not by them.
        if (this.#lent !== lent) return;
        this.#lent = undefined;
        left();
      });
      return true;
    });
  }

  takeBack(): Promise<void> {
    return this.#change(async () => {
      if (!this.#lent) return;
      await this.#back();
      await this.#again();
    });
  }

  stop(): Promise<void> {
    return this.#change(async () => {
      await this.#back();
      await this.#now?.stop();
      await this.#end();
    });
  }

  async #back(): Promise<void> {
    const lent = this.#lent;
    this.#lent = undefined;
    await lent?.close();
  }

  #change<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#changing.then(work);
    this.#changing = done.then(
      () => {},
      () => {},
    );
    return done;
  }

  async #begin(): Promise<void> {
    const { host, given, environment } = this.#options;
    const runner = await host.start({ ...given, environment });
    this.#now = runner;
    // Another one may have its place by then.
    void runner.gone.then(() => (this.#now === runner ? this.#end() : undefined));
  }

  /** The one before is gone, so without this one there is none. */
  #again(): Promise<void> {
    return this.#begin().catch(async (error) => {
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
