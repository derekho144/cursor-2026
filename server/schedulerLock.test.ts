/**
 * Proves withSchedulerLock is a real mutex under mysql2's default
 * CLIENT_FOUND_ROWS (where a held-lock no-op returns affectedRows=1).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";

vi.mock("./db", () => ({
  getDb: vi.fn(),
}));

import { getDb } from "./db";
import { releaseLock, withSchedulerLock } from "./schedulerLock";

const DATABASE_URL = "mysql://locktest:locktest@127.0.0.1:3306/locktest";

describe("withSchedulerLock (mysql2 FOUND_ROWS-safe)", () => {
  let pool: Pool;
  let skip = false;

  beforeAll(async () => {
    try {
      const mysql = await import("mysql2/promise");
      const { drizzle } = await import("drizzle-orm/mysql2");
      pool = mysql.createPool(DATABASE_URL);
      await pool.query("SELECT 1");
      await pool.query(`
        CREATE TABLE IF NOT EXISTS scheduler_locks (
          lock_key VARCHAR(128) PRIMARY KEY,
          locked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          locked_until TIMESTAMP NOT NULL,
          locked_by VARCHAR(64) NOT NULL DEFAULT 'scheduler'
        )
      `);
      const db = drizzle(pool);
      vi.mocked(getDb).mockResolvedValue(db as any);
    } catch (err) {
      skip = true;
      console.warn("[schedulerLock.test] skipping — no local MariaDB locktest DB:", err);
    }
  });

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
  });

  beforeEach(async () => {
    if (skip) return;
    await pool.query("DELETE FROM scheduler_locks");
  });

  it("acquires a free lock and runs the job", async () => {
    if (skip) return;
    let ran = 0;
    const acquired = await withSchedulerLock("test-lock", 60_000, async () => {
      ran += 1;
    });
    expect(acquired).toBe(true);
    expect(ran).toBe(1);
  });

  it("skips while another instance still holds the lock", async () => {
    if (skip) return;
    let first = 0;
    let second = 0;

    const a = await withSchedulerLock("test-lock", 60_000, async () => {
      first += 1;
    });
    const b = await withSchedulerLock("test-lock", 60_000, async () => {
      second += 1;
    });

    expect(a).toBe(true);
    expect(b).toBe(false);
    expect(first).toBe(1);
    expect(second).toBe(0);
  });

  it("re-acquires after the prior lock is released", async () => {
    if (skip) return;
    await withSchedulerLock("test-lock", 60_000, async () => {});
    await releaseLock("test-lock");

    let ran = 0;
    const acquired = await withSchedulerLock("test-lock", 60_000, async () => {
      ran += 1;
    });
    expect(acquired).toBe(true);
    expect(ran).toBe(1);
  });

  it("documents that affectedRows alone cannot detect a held lock", async () => {
    if (skip) return;
    // Seed a live lock the same way production does.
    await pool.query(
      `INSERT INTO scheduler_locks (lock_key, locked_at, locked_until, locked_by)
       VALUES ('held', NOW(), DATE_ADD(NOW(), INTERVAL 10 MINUTE), 'other')`
    );

    const [header] = await pool.execute(
      `INSERT INTO scheduler_locks (lock_key, locked_at, locked_until, locked_by)
       VALUES ('held', NOW(), DATE_ADD(NOW(), INTERVAL 10 MINUTE), 'challenger')
       ON DUPLICATE KEY UPDATE
         locked_at    = IF(locked_until < NOW(), VALUES(locked_at),    locked_at),
         locked_until = IF(locked_until < NOW(), VALUES(locked_until), locked_until),
         locked_by    = IF(locked_until < NOW(), VALUES(locked_by),    locked_by)`
    );
    const affectedRows = (header as any).affectedRows;
    // mysql2 CLIENT_FOUND_ROWS: matched no-op → 1 (not 0). Old code treated this as acquired.
    expect(affectedRows).toBe(1);

    let ran = 0;
    const acquired = await withSchedulerLock("held", 60_000, async () => {
      ran += 1;
    });
    expect(acquired).toBe(false);
    expect(ran).toBe(0);
  });
});
