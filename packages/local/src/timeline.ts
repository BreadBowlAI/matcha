import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Timeline, TimelineEvent } from '@matcha/core';
import type { LogEvent } from '@matcha/protocol';

/** One line of JSON per call. */
export class FileTimeline implements Timeline {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  async add(event: TimelineEvent): Promise<void> {
    try {
      await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
      await appendFile(this.#path, `${JSON.stringify(event)}\n`, { mode: 0o600 });
    } catch (error) {
      console.error('Matcha could not write its log:', error);
    }
  }

  async last(tenant: string, environments: 'all' | string[], count: number): Promise<LogEvent[]> {
    const text = await readFile(this.#path, 'utf8').catch(() => '');
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as TimelineEvent)
      .filter(
        ({ tenant: whose, env }) =>
          whose === tenant && (environments === 'all' || (env && environments.includes(env))),
      )
      .slice(-count)
      .map(({ tenant: _, ...event }) => event);
  }
}
