/**
 * Atomic claim before FH first-email SMTP.
 *
 * Watchdog heal + high-confidence backfill both select the same stuck jobs and
 * can run in parallel (separate scheduler locks). Claim via firstEmailSentAt
 * SENTINEL so only one healer may send.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";

/** Same epoch sentinel used by FH follow-up / quote follow-up claims. */
export const FH_FIRST_EMAIL_CLAIM_SENTINEL = new Date("1970-01-01T00:00:01.000Z");

function affectedRows(result: unknown): number {
  const r = result as { affectedRows?: number } | Array<{ affectedRows?: number }>;
  if (Array.isArray(r)) return Number(r[0]?.affectedRows ?? 0);
  return Number(r?.affectedRows ?? 0);
}

/** Returns true if this caller won the right to send the first email. */
export async function claimFHJobForFirstEmail(jobId: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const result = await db.execute(sql`
    UPDATE freehunter_jobs
    SET first_email_sent_at = ${FH_FIRST_EMAIL_CLAIM_SENTINEL},
        fh_updated_at = NOW()
    WHERE job_id = ${jobId}
      AND fh_job_status IN ('new', 'email_fetched')
      AND first_email_sent_at IS NULL
  `);
  return affectedRows(result) > 0;
}

/** Release claim after SMTP failure so another run can retry. */
export async function releaseFHJobFirstEmailClaim(jobId: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.execute(sql`
    UPDATE freehunter_jobs
    SET first_email_sent_at = NULL,
        fh_updated_at = NOW()
    WHERE job_id = ${jobId}
      AND first_email_sent_at = ${FH_FIRST_EMAIL_CLAIM_SENTINEL}
      AND fh_job_status IN ('new', 'email_fetched')
  `);
}

/** Finalize after confirmed SMTP success. */
export async function markFHJobFirstEmailSent(jobId: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.execute(sql`
    UPDATE freehunter_jobs
    SET fh_job_status = 'first_email_sent',
        first_email_sent_at = NOW(),
        fh_updated_at = NOW()
    WHERE job_id = ${jobId}
  `);
}

/** Startup / crash recovery: clear stuck SENTINEL claims (does not bump retries). */
export async function resetStuckFHFirstEmailClaims(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const result = await db.execute(sql`
    UPDATE freehunter_jobs
    SET first_email_sent_at = NULL,
        fh_updated_at = NOW()
    WHERE first_email_sent_at = ${FH_FIRST_EMAIL_CLAIM_SENTINEL}
       OR first_email_sent_at = '1970-01-01 00:00:01'
  `);
  return affectedRows(result);
}
