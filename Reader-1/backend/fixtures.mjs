// Tests only. Simulate the Cloudflare binding API with genuine SQLite.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { timingSafeEqual } from 'node:crypto';
import { registerHooks } from 'node:module';
crypto.subtle.timingSafeEqual = timingSafeEqual;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'cloudflare:workers') return next(specifier, context);
    return { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true };
  }
});
const { default: worker, ReaderTasks } = await import('./worker.mjs');

export function storage() {
  const db = new DatabaseSync(':memory:');
  let alarm;
  return {
    sql: {
      exec(query, ...params) {
        const stmt = db.prepare(query);
        const args = params.map(p => p instanceof ArrayBuffer ? new Uint8Array(p) : p);
        if (stmt.columns().length) {
          const rows = stmt.all(...args);
          return { toArray: () => rows, one: () => { assert.equal(rows.length, 1); return rows[0]; } };
        }
        return { rowsWritten: stmt.run(...args).changes };
      }
    },
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async setAlarm(time) { alarm = time; }, async getAlarm() { return alarm; }
  };
}

export { worker, ReaderTasks };
