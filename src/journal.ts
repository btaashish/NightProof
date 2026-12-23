import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { render } from '../ui/report.js';

type Event = Parameters<typeof render>[0][number];
export class Stop extends Error {}
export function requireTrue(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Stop(reason);
}

// A dedicated local lock DB lets the OS release the lease even on a hard kill.
// The WAL journal itself commits every effect independently of this lease.
export class Journal {
  private readonly db: DatabaseSync;
  private readonly lease: DatabaseSync;
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.lease = new DatabaseSync(join(dir, 'writer.lock.sqlite'));
    try { this.lease.exec('BEGIN IMMEDIATE'); }
    catch { this.lease.close(); throw new Stop('Another writer holds the shift lock'); }
    this.db = new DatabaseSync(join(dir, 'journal.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, at TEXT, shift TEXT, kind TEXT, job TEXT, detail TEXT);`);
  }
  close() { this.db.close(); this.lease.close(); }
  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM state WHERE key=?').get(key);
    return row && JSON.parse(String(row.value));
  }
  set(key: string, data: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run(key, JSON.stringify(data));
  }
  record(shift: string, kind: string, job: string, detail: string, changes: Record<string, unknown> = {}) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [k, v] of Object.entries(changes)) this.set(k, v);
      this.db.prepare('INSERT INTO events(at,shift,kind,job,detail) VALUES(?,?,?,?,?)')
        .run(new Date().toISOString(), shift, kind, job, detail);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    this.export();
  }
  events() { return this.db.prepare('SELECT at,shift,kind,job,detail FROM events ORDER BY seq').all() as Event[]; }
  artifact(name: string, data: string) {
    const target = join(this.dir, name);
    const temp = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temp, data, { mode: 0o600, flush: true });
    renameSync(temp, target);
  }
  export() {
    const events = this.events();
    const report = render(events);
    this.artifact('events.jsonl', events.map(e => JSON.stringify(e) + '\n').join(''));
    this.artifact('morning.md', report.markdown);
    this.artifact('index.html', report.html);
  }
  // Never blindly replay a write whose acknowledgement was lost.
  async effect<T>(key: string, perform: () => Promise<T>, reconcile: () => Promise<T | undefined>) {
    const prior = this.get<{result?: T}>(key);
    if (prior?.result !== undefined) return prior.result;
    if (!prior) this.set(key, {});
    const result = prior ? await reconcile() : await perform();
    requireTrue(result !== undefined, 'Ambiguous external effect; inspect before retrying');
    this.set(key, { result });
    return result;
  }
}
