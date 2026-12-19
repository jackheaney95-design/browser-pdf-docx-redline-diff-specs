/**
 * Free vs Pro rules (pure, testable).
 * Free: up to 3 comparisons per local day (stored in localStorage), up to 5 pages per document, full interactive
 * side-by-side and unified redline views and high-risk flags. The built-in samples are always free and never counted.
 * Pro: unlimited comparisons and pages, plus HTML / PDF redline report, change-log CSV and Markdown summary exports.
 */
export const FREE_DAILY_COMPARISONS = 3;
export const FREE_PAGES_PER_DOC = 5;

export const COMPARISONS_KEY = 'diffdrop.comparisons.v1';

export interface ComparisonLog {
  day: string;
  count: number;
}

export function localDay(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Resets the counter on a new local day and repairs malformed values. */
export function normalizeLog(log: Partial<ComparisonLog> | null | undefined, day: string): ComparisonLog {
  if (!log || log.day !== day || typeof log.count !== 'number' || !Number.isFinite(log.count) || log.count < 0) return { day, count: 0 };
  return { day, count: Math.floor(log.count) };
}

export type ComparisonDecision =
  | { allowed: true; counted: boolean; log: ComparisonLog; remaining: number }
  | { allowed: false; log: ComparisonLog; remaining: 0 };

/** Decide whether one more comparison may run, returning the updated log (the caller persists it). */
export function decideComparison(opts: { pro: boolean; sample: boolean; log: ComparisonLog; limit?: number }): ComparisonDecision {
  const limit = opts.limit ?? FREE_DAILY_COMPARISONS;
  const { log } = opts;
  const remaining = Math.max(0, limit - log.count);
  if (opts.pro || opts.sample) return { allowed: true, counted: false, log, remaining };
  if (log.count >= limit) return { allowed: false, log, remaining: 0 };
  const next = { day: log.day, count: log.count + 1 };
  return { allowed: true, counted: true, log: next, remaining: limit - next.count };
}

/** Pages to read from each document: free stops after FREE_PAGES_PER_DOC. */
export function pageLimit(pro: boolean, sample = false): number {
  return pro || sample ? Infinity : FREE_PAGES_PER_DOC;
}

export function canExport(pro: boolean): boolean {
  return pro;
}

