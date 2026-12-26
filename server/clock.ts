// The store clock (§13). ALL store logic reads time from here, never from Date.now() directly.
// It is real time plus an offset stored in the database, so the server and the CLI always agree.
import { db } from './db.ts';
import { pragueDate } from './calendar.ts';

function readOffset(): number {
  const row = db.prepare("SELECT value FROM kv WHERE key = 'clock_offset_ms'").get() as { value: string } | undefined;
  return row ? Number(row.value) : 0;
}

export const clock = {
  now(): Date {
    return new Date(Date.now() + readOffset());
  },
  iso(): string {
    return clock.now().toISOString();
  },
  /** Today's date in Prague, by the store clock. */
  today(): string {
    return pragueDate(clock.now());
  },
  offsetMs(): number {
    return readOffset();
  },
  setOffset(ms: number) {
    db.prepare("INSERT INTO kv (key, value) VALUES ('clock_offset_ms', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(String(Math.round(ms)));
  },
  /** Make the store clock read `target` right now (time keeps flowing from there). */
  setTo(target: Date) {
    clock.setOffset(target.getTime() - Date.now());
  },
  shiftBy(ms: number) {
    clock.setOffset(readOffset() + ms);
  },
  reset() {
    db.prepare("DELETE FROM kv WHERE key = 'clock_offset_ms'").run();
  },
};
