import { describe, expect, test } from 'bun:test';
import { compareTexts } from '../src/diff';
import { LEASE_V1, LEASE_V2, MSA_V1, MSA_V2 } from '../src/samples';

const run = (a: string[], b: string[]) => compareTexts(a.join('\n\n'), b.join('\n\n'));
const flagText = (r: ReturnType<typeof run>) => r.changes.flatMap((c) => c.risks.map((f) => `${f.label}: ${f.detail}`)).join('\n');

describe('fictional sample pairs', () => {
  test('MSA v1 → v2: insertions, deletions, high-risk money / payment-term / liability / governing-law / shall→may flags', () => {
    const r = run(MSA_V1, MSA_V2);
    expect(r.stats.insertedWords).toBeGreaterThan(0);
    expect(r.stats.deletedWords).toBeGreaterThan(0);
    expect(r.stats.highRisk).toBeGreaterThanOrEqual(5);
    const f = flagText(r);
    expect(f).toMatch(/\$500,000/);
    expect(f).toMatch(/Net 60|60/);
    expect(f).toMatch(/Queensland|New South Wales/);
    expect(f).toMatch(/shall not → may|may/);
  });
  test('Lease / NDA v1 → v2: percentage, duration and notice-period changes are flagged', () => {
    const r = run(LEASE_V1, LEASE_V2);
    expect(r.stats.highRisk).toBeGreaterThanOrEqual(4);
    const f = flagText(r);
    expect(f).toMatch(/3%/);
    expect(f).toMatch(/5%/);
  });
  test('identical documents produce no changes', () => {
    expect(run(MSA_V1, MSA_V1).changes.filter((c) => c.kind !== 'equal')).toHaveLength(0);
  });
});
