import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Timeline, TimelineEvent } from '@matcha/core';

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
}
