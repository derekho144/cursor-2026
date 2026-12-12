/**
 * schedulerLock.ts — DB-based distributed mutex for scheduled jobs
 *
 * Problem: Both the internal Node.js scheduler (setInterval) and external
 * Heartbeat HTTP endpoints trigger the same job functions. When they fire
 * within the same second, both read "no lock" and execute concurrently,
 * causing duplicate emails or double-processing.
 *
 * Solution: Use MySQL's atomic INSERT + ON DUPLICATE KEY UPDATE with a
 * "locked_until" TTL, then confirm ownership by reading back a unique
 * owner token. Only the first caller acquires the lock; subsequent
 * callers within the TTL window are skipped.
 *
 * Why not affectedRows?
 * mysql2 enables CLIENT_FOUND_ROWS by default. A no-op
 * ON DUPLICATE KEY UPDATE on a still-held lock returns affectedRows=1
 * (row matched), not 0 — so an affectedRows===0 check never skips and
 * the mutex is a no-op. Owner-token read-back is FOUND_ROWS-safe.
 *
 * Usage:
 *   import { withSchedulerLock } from "./schedulerLock";
 *
 *   await withSchedulerLock("fh-followup", 10 * 60 * 1000, async () => {
 *     await runFHFollowUpEmails();
 *   });
 */

import { randomUUID } from "crypto";
import { getDb } from "./db";
import { schedulerLocks } from "../drizzle/schema";
import { and, eq, gte, sql } from "drizzle-orm";

/**
 * Acquire a distributed lock and run `fn` if successful.
 *
 * @param lockKey   Unique identifier for the job (e.g. "fh-followup")
 * @param ttlMs     Lock TTL in milliseconds. The lock is held for this long.
 *                  Set it slightly longer than the expected job duration.
 * @param fn        The async function to run if the lock is acquired.
 * @returns         true if the lock was acquired and fn was executed,
 *                  false if another instance already holds the lock.
 */
export async function withSchedulerLock(
  lockKey: string,
  ttlMs: number,
  fn: () => Promise<void>
): Promise<boolean> {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + ttlMs);
  // Unique per attempt so we can tell "we wrote this row" from "matched existing".
  // Keep under varchar(64): host ≤20 + ":" + uuid(36) ≤ 57.
  const host = (process.env.HOSTNAME ?? "scheduler").slice(0, 20);
  const owner = `${host}:${randomUUID()}`;

  try {
    // Atomic upsert:
    // - INSERT a new lock row if none exists
    // - UPDATE only if the existing lock has already expired (locked_until < NOW())
    // - If the existing lock is still valid, the UPDATE is a no-op
    const db = await getDb();
    if (!db) {
      // DB unavailable — run without lock (fail-open)
      await fn();
      return true;
    }

    // Assignment order matters: MySQL/MariaDB UPDATE expressions see earlier
    // assignments in the same clause. Claim locked_by first while locked_until
    // still reflects the prior TTL; then refresh timestamps only if we own it.
    // (Updating locked_until before locked_by made expiry re-acquire impossible.)
    await db.execute(sql`
      INSERT INTO scheduler_locks (lock_key, locked_at, locked_until, locked_by)
      VALUES (${lockKey}, ${now}, ${lockedUntil}, ${owner})
      ON DUPLICATE KEY UPDATE
        locked_by    = IF(locked_until < NOW(), VALUES(locked_by),    locked_by),
        locked_at    = IF(locked_by = VALUES(locked_by), VALUES(locked_at),    locked_at),
        locked_until = IF(locked_by = VALUES(locked_by), VALUES(locked_until), locked_until)
    `);

    // Confirm we own the lock. Do not use affectedRows — with mysql2's
    // CLIENT_FOUND_ROWS, a held-lock no-op still reports affectedRows=1.
    const owned = await db
      .select({ lockedBy: schedulerLocks.lockedBy })
      .from(schedulerLocks)
      .where(
        and(
          eq(schedulerLocks.lockKey, lockKey),
          eq(schedulerLocks.lockedBy, owner),
          gte(schedulerLocks.lockedUntil, now)
        )
      )
      .limit(1);

    if (owned.length === 0) {
      console.log(`[SchedulerLock] "${lockKey}" is locked by another instance, skipping.`);
      return false;
    }

    // We acquired the lock — run the job
    try {
      await fn();
    } catch (err) {
      console.error(`[SchedulerLock] "${lockKey}" job threw an error:`, err);
      // Release the lock early on failure so the next run can retry sooner
      await releaseLock(lockKey);
    }

    return true;
  } catch (dbErr) {
    // If the lock table itself has an issue, fall through and run the job
    // (fail-open: better to risk a duplicate than to silently skip the job)
    console.error(`[SchedulerLock] DB error acquiring lock "${lockKey}", running without lock:`, dbErr);
    try { await fn(); } catch (_) {}
    return true;
  }
}

/**
 * Manually release a lock before its TTL expires.
 * Useful when a job fails and you want the next run to retry immediately.
 */
export async function releaseLock(lockKey: string): Promise<void> {
  try {
    // Set locked_until to the past so the next INSERT ... ON DUPLICATE KEY UPDATE
    // will treat it as expired and overwrite it.
    const db = await getDb();
    if (!db) return;
    await db.execute(sql`
      UPDATE scheduler_locks
      SET locked_until = DATE_SUB(NOW(), INTERVAL 1 SECOND)
      WHERE lock_key = ${lockKey}
    `);
  } catch (err) {
    console.error(`[SchedulerLock] Failed to release lock "${lockKey}":`, err);
  }
}
