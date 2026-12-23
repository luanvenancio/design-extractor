import { randomUUID } from "crypto";
import type { Database } from "bun:sqlite";
import { siteKey } from "@core/logic/site";
import { normalizeUrl } from "@core/logic/url";
import { query } from "@infra/sqlite/query";

/** "unchanged": the address was visited, but the page is not different enough from its newest version to keep a new one. */
export type JobState = "queued" | "running" | "done" | "failed" | "unchanged" | "cancelled";

export interface Job {
  readonly id: string;
  readonly url: string;
  readonly site: string;
  readonly state: JobState;
  readonly attempts: number;
  readonly createdAt: number;
}

export interface Settings {
  readonly paused: boolean;
  readonly pages: number;
  readonly perSite: number;
}

/** A job that was running at this many unclean stops is not tried again, so one bad page cannot loop. */
const MAX_UNCLEAN_STOPS = 2;

const COLUMNS = "id, url, site, state, attempts, created_at AS createdAt";

const keyOf = (url: string) => {
  const key = normalizeUrl(url) ?? url;
  return { key, site: siteKey(key) };
};

/**
 * The `capture_jobs` table: what has been asked for and how far it got. Finished rows stay
 * until the next import starts, so the counts describe the current one.
 */
export const createJobStore = (db: Database) => {
  const get = (id: string) => db.query(`SELECT ${COLUMNS} FROM capture_jobs WHERE id = ?`).get(id) as Job;
  const setState = (id: string, state: JobState) => db.run(`UPDATE capture_jobs SET state = ? WHERE id = ?`, [state, id]);
  const inState = (state: JobState) =>
    db.query(`SELECT ${COLUMNS} FROM capture_jobs WHERE state = ? ORDER BY created_at, rowid`).all(state) as Job[];

  const claimNext = db.transaction((perSite: number): Job | null => {
    const next = db
      .query(
        `SELECT id FROM capture_jobs j WHERE state = 'queued'
           AND (SELECT COUNT(*) FROM capture_jobs r WHERE r.state = 'running' AND r.site = j.site) < ?
         ORDER BY created_at, rowid LIMIT 1`,
      )
      .get(perSite) as { id: string } | null;
    if (!next) return null;
    db.run(`UPDATE capture_jobs SET state = 'running', attempts = attempts + 1 WHERE id = ?`, [next.id]);
    return get(next.id);
  });

  const bind = (jobId: string, setId?: string) => {
    if (setId) db.run(`INSERT OR IGNORE INTO job_sets (job_id, set_id) VALUES (?, ?)`, [jobId, setId]);
  };

  /** The page as saved (which a redirect may have moved) joins the job's sets that are still there and not archived. */
  const finishJob = db.transaction((id: string, state: JobState, captureId?: string) => {
    setState(id, state);
    if (!captureId || (state !== "done" && state !== "unchanged")) return;
    db.run(
      `INSERT OR IGNORE INTO set_pages (set_id, url, added_at)
       SELECT s.id, c.url, ? FROM job_sets j JOIN sets s ON s.id = j.set_id AND s.archived_at IS NULL JOIN captures c ON c.id = ?
       WHERE j.job_id = ?`,
      [Date.now(), captureId, id],
    );
  });

  return {
    add: (url: string, setId?: string) =>
      query("jobs.add", (): { job: Job; created: boolean } => {
        const { key, site } = keyOf(url);
        const same = db.query(`SELECT ${COLUMNS} FROM capture_jobs WHERE url_key = ? AND state IN ('queued', 'running')`).get(key) as Job | null;
        if (same) {
          bind(same.id, setId);
          return { job: same, created: false };
        }
        db.run(`DELETE FROM capture_jobs WHERE NOT EXISTS (SELECT 1 FROM capture_jobs WHERE state IN ('queued', 'running'))`);
        db.run(`DELETE FROM job_sets WHERE job_id NOT IN (SELECT id FROM capture_jobs)`);
        const id = randomUUID();
        db.run(`INSERT INTO capture_jobs (id, url, created_at, site, url_key) VALUES (?, ?, ?, ?, ?)`, [id, url, Date.now(), site, key]);
        bind(id, setId);
        return { job: get(id), created: true };
      }),

    /** The oldest queued job whose site has fewer than `perSite` running; it is now running. */
    claim: (perSite: number) => query("jobs.claim", () => claimNext(perSite)),

    finish: (id: string, state: "done" | "failed" | "unchanged" | "cancelled", captureId?: string) =>
      query("jobs.finish", () => void finishJob(id, state, captureId)),

    /** A clean stop: back to the queue, and the run does not count. */
    release: (id: string) =>
      query(
        "jobs.release",
        () => void db.run(`UPDATE capture_jobs SET state = 'queued', attempts = attempts - 1 WHERE id = ? AND state = 'running'`, [id]),
      ),

    /** At startup: rows left running were cut off. Returns the ones given up on. */
    recover: () =>
      query("jobs.recover", (): Job[] => {
        // rows written before these columns existed have no key or site yet
        const old = db.query(`SELECT id, url FROM capture_jobs WHERE url_key = ''`).all() as { id: string; url: string }[];
        for (const row of old) {
          const { key, site } = keyOf(row.url);
          db.run(`UPDATE capture_jobs SET url_key = ?, site = ? WHERE id = ?`, [key, site, row.id]);
        }
        return inState("running").flatMap((job) => {
          const givenUp = job.attempts >= MAX_UNCLEAN_STOPS;
          setState(job.id, givenUp ? "failed" : "queued");
          return givenUp ? [get(job.id)] : [];
        });
      }),

    open: () => query("jobs.open", (): Job[] => [...inState("running"), ...inState("queued")]),

    cancelQueued: () =>
      query("jobs.cancelQueued", (): Job[] => {
        const queued = inState("queued");
        db.run(`UPDATE capture_jobs SET state = 'cancelled' WHERE state = 'queued'`);
        return queued.map((job) => ({ ...job, state: "cancelled" as const }));
      }),

    counts: () =>
      query("jobs.counts", (): Record<JobState, number> => {
        const counts: Record<JobState, number> = { queued: 0, running: 0, done: 0, failed: 0, unchanged: 0, cancelled: 0 };
        for (const row of db.query(`SELECT state, COUNT(*) AS n FROM capture_jobs GROUP BY state`).all() as { state: JobState; n: number }[])
          counts[row.state] = row.n;
        return counts;
      }),

    /** When the current import was asked for: the oldest row kept, or null with none. */
    since: () => query("jobs.since", () => (db.query(`SELECT MIN(created_at) AS at FROM capture_jobs`).get() as { at: number | null }).at),

    settings: (defaults: Settings) =>
      query("jobs.settings", (): Settings => {
        const rows = db.query(`SELECT key, value FROM queue_settings`).all() as { key: string; value: string }[];
        return { ...defaults, ...Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)])) };
      }),

    saveSettings: (patch: Partial<Settings>) =>
      query("jobs.saveSettings", () => {
        for (const [key, value] of Object.entries(patch))
          db.run(`INSERT OR REPLACE INTO queue_settings (key, value) VALUES (?, ?)`, [key, JSON.stringify(value)]);
      }),
  };
};

export type JobStore = ReturnType<typeof createJobStore>;
