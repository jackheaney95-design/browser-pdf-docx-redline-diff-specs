import { describe, expect, test } from 'bun:test';
import { compareTexts, diffWords } from '../src/diff';
import { detectModalityFlips, detectRisks, editSummary, riskTags } from '../src/risk';

const flagsFor = (a: string, b: string) => {
  const r = compareTexts(a, b);
  return r.changes.filter((c) => c.kind !== 'equal').flatMap((c) => c.risks);
};
const cats = (a: string, b: string) => [...new Set(flagsFor(a, b).map((f) => f.category))].sort();

describe('numbers', () => {
  test('dollar amounts with before → after detail (no trailing commas)', () => {
    const f = flagsFor('Liability is capped at $500,000, whichever is greater.', 'Liability is capped at $50,000, whichever is greater.');
    expect(f.find((x) => x.category === 'money')?.detail).toBe('$500,000 → $50,000');
    expect(f.some((x) => x.category === 'liability')).toBe(true);
  });
  test('A$, AUD and "dollars" formats', () => {
    expect(cats('The fee is A$1,200 a month.', 'The fee is A$1,500 a month.')).toContain('money');
    expect(cats('Pay AUD 300 on signing.', 'Pay AUD 900 on signing.')).toContain('money');
    expect(cats('Pay 50 dollars.', 'Pay 70 dollars.')).toContain('money');
  });
  test('percentages', () => {
    const f = flagsFor('Rent increases by 3% each year.', 'Rent increases by 5% each year.');
    expect(f.find((x) => x.category === 'percentage')?.detail).toBe('3% → 5%');
    expect(cats('Interest of 2 per cent applies.', 'Interest of 4 per cent applies.')).toContain('percentage');
  });
  test('dates, notice periods and Net payment terms', () => {
    expect(flagsFor('Pay within Net 14.', 'Pay within Net 60.').find((x) => x.category === 'date')?.detail).toBe('Net 14 → Net 60');
    expect(flagsFor('Give 30 days notice to remedy.', 'Give 7 days notice to remedy.').find((x) => x.category === 'date')?.detail).toBe('30 days → 7 days');
    expect(cats('Starts on 1 July 2027 here.', 'Starts on 1 August 2027 here.')).toContain('date');
    expect(cats('Due by 01/07/2027 here.', 'Due by 15/07/2027 here.')).toContain('date');
    expect(cats('Respond within 10 business days.', 'Respond within 2 business days.')).toContain('date');
  });
  test('other numbers fall back to "number"', () => {
    expect(cats('Supply 40 units per order.', 'Supply 25 units per order.')).toEqual(['number']);
  });
  test('wording-only changes without numbers or terms are not high-risk', () => {
    expect(flagsFor('The parties will meet to discuss progress.', 'The parties will meet to talk about progress.')).toEqual([]);
  });
});

describe('legal terms', () => {
  const cases: [string, string, string][] = [
    ['The Supplier indemnifies the Client against claims.', 'The Supplier indemnifies the Client against all claims and losses.', 'indemnity'],
    ['Either party may terminate on notice.', 'Either party may terminate immediately on notice.', 'termination'],
    ['All Intellectual Property vests in the Client.', 'All Intellectual Property remains with the Supplier.', 'ip'],
    ['This agreement is governed by the laws of Queensland.', 'This agreement is governed by the laws of Victoria.', 'governing-law'],
    ['Confidential Information excludes public information and information disclosed to advisers.', 'Confidential Information excludes public information.', 'confidentiality'],
    ['The Employee must not solicit clients for 6 months.', 'The Employee must not solicit clients for 18 months.', 'non-compete'],
    ['The term is 12 months.', 'The term is 12 months and renews automatically for successive terms.', 'auto-renewal'],
    ['Each party’s liability excludes indirect loss.', 'Each party’s liability excludes indirect and direct loss.', 'liability'],
  ];
  for (const [a, b, cat] of cases) test(cat, () => expect(cats(a, b) as string[]).toContain(cat));
  test('added and removed clauses are flagged with their term', () => {
    const f = flagsFor('Intro words here.', 'Intro words here.\n\nThis Agreement renews automatically each year.');
    expect(f.find((x) => x.category === 'auto-renewal')?.detail).toBe('clause added: "renews automatically"');
    const g = flagsFor('Intro words here.\n\nThe Landlord indemnifies the Tenant.', 'Intro words here.');
    expect(g.find((x) => x.category === 'indemnity')?.detail).toBe('clause removed: "indemnifies"');
  });
});

describe('negation and modality flips', () => {
  test('shall → shall not (inserted "not")', () => {
    const f = flagsFor('The Supplier shall disclose the source code.', 'The Supplier shall not disclose the source code.');
    expect(f.find((x) => x.category === 'modality')?.detail).toBe('shall → shall not');
  });
  test('will not → will (removed "not")', () => {
    expect(flagsFor('The Client will not be charged for travel.', 'The Client will be charged for travel.').find((x) => x.category === 'modality')?.detail).toBe('will not → will');
  });
  test('may ↔ must, shall not → may, include → exclude, and → or, exclusive flips', () => {
    const d = (a: string, b: string) => flagsFor(a, b).filter((x) => x.category === 'modality').map((x) => x.detail);
    expect(d('The Tenant may insure the fit-out.', 'The Tenant must insure the fit-out.')).toContain('may → must');
    expect(d('The Supplier shall not subcontract the work.', 'The Supplier may subcontract the work.')).toContain('shall not → may');
    expect(d('Fees include travel costs.', 'Fees exclude travel costs.')).toContain('include → exclude');
    expect(d('Notice by post and email.', 'Notice by post or email.')).toContain('and → or');
    expect(d('A non-exclusive licence is granted.', 'An exclusive licence is granted.')).toContain('non-exclusive → exclusive');
  });
  test('detectModalityFlips works on raw ops', () => {
    expect(detectModalityFlips(diffWords('It is binding.', 'It is not binding.'), 'It is binding.', 'It is not binding.')).toEqual(['is → is not']);
  });
  test('pure moves are never risky', () => {
    expect(detectRisks({ kind: 'moved', ops: [{ type: 'equal', text: 'Liability is $5.' }], oldText: 'Liability is $5.', newText: 'Liability is $5.' })).toEqual([]);
  });
});

describe('helpers', () => {
  test('editSummary and riskTags', () => {
    expect(editSummary(diffWords('pay in 14 days', 'pay in 60 days'))).toBe('"14" → "60"');
    expect(editSummary(diffWords('pay now', 'pay now please'))).toBe('added "please"');
    expect(riskTags([{ category: 'money', label: 'Dollar amount / fee', detail: 'a' }, { category: 'money', label: 'Dollar amount / fee', detail: 'b' }])).toEqual(['Dollar amount / fee']);
  });
});
