import { chmodSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { VaultStore } from '@matcha/core';
import type { Box } from '@matcha/protocol';

/** See docs/11-vault-protocol.md. Any database can hold these two tables. */
const TABLES = `
  CREATE TABLE IF NOT EXISTS vaults (
    id       TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    head     TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS boxes (
    vault    TEXT NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    id       TEXT NOT NULL,
    revision INTEGER NOT NULL,
    sealed   TEXT,
    PRIMARY KEY (vault, id)
  );
`;

/** Vaults in one file on this machine. */
export class SqliteStore implements VaultStore {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    chmodSync(path, 0o600);
    // What was written over is wiped, so an old lock can't be found in the file.
    this.#db.exec('PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON');
    this.#db.exec(TABLES);
  }

  async read(vault: string, since = 0) {
    return this.#all('BEGIN', () => {
      const found = this.#db.prepare('SELECT revision, head FROM vaults WHERE id = ?').get(vault);
      if (!found) return undefined;
      const rows = this.#db
        .prepare('SELECT id, revision, sealed FROM boxes WHERE vault = ? AND revision > ?')
        .all(vault, since);
      const boxes = rows.map(({ id, revision, sealed }) => ({
        id,
        revision,
        ...(sealed !== null && { sealed }),
      })) as Box[];
      return { revision: Number(found.revision), head: JSON.parse(String(found.head)), boxes };
    });
  }

  async write(vault: string, { after, head, boxes = [] }: Parameters<VaultStore['write']>[1]) {
    return this.#all('BEGIN IMMEDIATE', () => {
      const found = this.#db.prepare('SELECT revision FROM vaults WHERE id = ?').get(vault);
      if (after !== (found?.revision ?? 0)) return false;
      if (!found && !head) throw new Error('A new vault needs a head.');
      const text = head ? JSON.stringify(head) : null;
      if (found) {
        this.#db
          .prepare('UPDATE vaults SET revision = ?, head = coalesce(?, head) WHERE id = ?')
          .run(after + 1, text, vault);
      } else {
        this.#db.prepare('INSERT INTO vaults VALUES (?, ?, ?)').run(vault, after + 1, text);
      }
      const put = this.#db.prepare('INSERT OR REPLACE INTO boxes VALUES (?, ?, ?, ?)');
      for (const { id, sealed } of boxes) put.run(vault, id, after + 1, sealed ?? null);
      return true;
    });
  }

  async delete(vault: string) {
    this.#db.prepare('DELETE FROM vaults WHERE id = ?').run(vault);
  }

  /** All of it or nothing. */
  #all<T>(begin: string, work: () => T): T {
    this.#db.exec(begin);
    try {
      const made = work();
      this.#db.exec('COMMIT');
      return made;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }
}
