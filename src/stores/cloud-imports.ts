import { create } from 'zustand';
import { ApiError } from '@/api/client';
import {
  type CloudJob, cancelJob, createImport, listJobs, retryJob, type SelectionEntry,
} from '@/api/cloud-import';
import { rememberActiveJobs } from '@/lib/job-activity';

export const ACTIVE_CLOUD_STATUSES = new Set(['discovering', 'running']);

/** Percent complete, or null when the total is not yet meaningful. */
export function jobProgress(
  job: Pick<CloudJob, 'status' | 'total_bytes' | 'completed_bytes'>,
): number | null {
  if (job.status === 'discovering') return null;
  if (!job.total_bytes) return null;
  return Math.min(100, Math.floor((job.completed_bytes / job.total_bytes) * 100));
}

/** Ids of jobs currently in an active status (discovering/running). */
export function activeJobIds(jobs: CloudJob[]): Set<string> {
  return new Set(jobs.filter((j) => ACTIVE_CLOUD_STATUSES.has(j.status)).map((j) => j.id));
}

/**
 * Ids of jobs that just crossed from an active status (discovering/running)
 * to a terminal one (complete/failed/cancelled) - i.e. left `prevActiveIds`
 * and are no longer active in `jobs`. A job whose id was never in
 * prevActiveIds (freshly observed already-terminal, or simply untracked so
 * far) is not reported: there is no active -> terminal edge to see, just a
 * terminal job appearing.
 *
 * Pure and React-free on purpose - this used to live inside a useEffect in
 * pages/use-cloud-import-refresh.ts, reachable only while a component called
 * its hook. The caller (now the module-scope subscriber in
 * lib/query-client.ts) owns the prevActiveIds -> next-prevActiveIds
 * bookkeeping across calls (via `activeJobIds`, above); this function only
 * ever answers "what completed between these two snapshots", which keeps it
 * as unit-testable as jobProgress/retryAfterFromError below without needing
 * to render anything.
 *
 * Deliberately NOT workspace-scoped (the old hook filtered on
 * `job.workspace_id`, which only worked because a page component knows its
 * own workspace). A module-scope subscriber has no "current workspace" to
 * filter on, and doesn't need one: React Query only refetches queries with
 * active observers, so an invalidation for a workspace nobody is viewing
 * costs nothing.
 */
export function completedJobIds(prevActiveIds: ReadonlySet<string>, jobs: CloudJob[]): string[] {
  const currentActive = activeJobIds(jobs);
  return jobs
    .filter((j) => prevActiveIds.has(j.id) && !currentActive.has(j.id))
    .map((j) => j.id);
}

export const CLOUD_IMPORT_POLL_MS = 5_000;
// Singleton interval, not store state - matches stores/remote-downloads.ts's
// timer exactly (same POLL_MS, same "only run while something is active"
// shape). Module-scoped rather than tied to any one component's mount
// lifecycle, because `jobs` is read by more than one subscriber
// (ImportProgressCard, and the module-scope completion listener in
// lib/query-client.ts) and none of them should own starting/stopping a
// shared poll.
let pollTimer: ReturnType<typeof setInterval> | null = null;

interface CloudImportState {
  jobs: CloudJob[];
  refresh: () => Promise<void>;
  start: (args: {
    accountId: string;
    workspaceId: string;
    destFolderId: string | null;
    selection: SelectionEntry[];
  }) => Promise<string>;
  cancel: (id: string) => Promise<void>;
  /** Failed files of a finished job back into the queue; resolves to how many. */
  retry: (id: string) => Promise<number>;
}

export const useCloudImports = create<CloudImportState>((set, get) => ({
  jobs: [],

  // A2 moves job execution into a server-side Durable Object, which owns
  // driving the job to completion - refresh() must never kick off any
  // client-side WORK loop (the DO's single-threading only protects against
  // two DOs racing each other, not against a browser tab also poking the
  // same job). It still has to keep the UI current, though: now that the old
  // drive() loop is gone, refresh() is the only thing that ever calls
  // listJobs() again after the first one, so it owns a small
  // self-starting/self-stopping poll timer (see pollTimer above) that runs
  // only while at least one job is in an active status and clears itself
  // the moment none are - an idle page (or one whose only job just
  // finished) costs zero further requests.
  async refresh() {
    try {
      const jobs = await listJobs();
      set({ jobs });
      const hasActive = jobs.some((j) => ACTIVE_CLOUD_STATUSES.has(j.status));
      // The sidebar indicator only lists jobs on mount when this says yes -
      // see lib/job-activity.ts.
      rememberActiveJobs('cloud', hasActive);
      if (hasActive && !pollTimer) {
        pollTimer = setInterval(() => { void get().refresh(); }, CLOUD_IMPORT_POLL_MS);
      }
      if (!hasActive && pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    } catch {
      // Network hiccup: keep the last known list rather than blanking the UI.
    }
  },

  async start(args) {
    const { job_id } = await createImport(args);
    await get().refresh();
    return job_id;
  },

  async cancel(id) {
    await cancelJob(id);
    await get().refresh();
  },

  async retry(id) {
    const { retried } = await retryJob(id);
    // The job is active again, so this restarts the poll as well.
    await get().refresh();
    return retried;
  },
}));

/** Seconds to wait if this error is a 429, else null when it is genuinely fatal. */
export function retryAfterFromError(err: unknown): number | null {
  if (!(err instanceof ApiError) || err.status !== 429) return null;
  try {
    const body = JSON.parse(err.body) as { retryAfterSeconds?: number };
    return typeof body.retryAfterSeconds === 'number' && body.retryAfterSeconds > 0
      ? body.retryAfterSeconds
      : 30;
  } catch {
    return 30;
  }
}
