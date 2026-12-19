import { describe, expect, test } from 'bun:test';
import { canExport, decideComparison, FREE_DAILY_COMPARISONS, FREE_PAGES_PER_DOC, localDay, normalizeLog, pageLimit } from '../src/gating';

describe('free-tier gating', () => {
  const day = localDay(new Date(2026, 11, 19, 9));
  test('3 comparisons a day, the 4th is refused', () => {
    let log = normalizeLog(null, day);
    for (let i = 0; i < FREE_DAILY_COMPARISONS; i++) {
      const d = decideComparison({ pro: false, sample: false, log });
      expect(d.allowed).toBe(true);
      if (d.allowed) log = d.log;
    }
    expect(decideComparison({ pro: false, sample: false, log }).allowed).toBe(false);
  });
  test('samples and Pro are never counted', () => {
    const full = { day, count: FREE_DAILY_COMPARISONS };
    expect(decideComparison({ pro: false, sample: true, log: full }).allowed).toBe(true);
    expect(decideComparison({ pro: true, sample: false, log: full }).allowed).toBe(true);
  });
  test('a new day resets the counter', () => {
    expect(normalizeLog({ day: '2000-01-01', count: 3 }, day).count).toBe(0);
  });
  test('5 pages per document free, unlimited Pro, exports Pro-only', () => {
    expect(pageLimit(false)).toBe(FREE_PAGES_PER_DOC);
    expect(pageLimit(true)).toBe(Infinity);
    expect(canExport(false)).toBe(false);
    expect(canExport(true)).toBe(true);
  });
});
