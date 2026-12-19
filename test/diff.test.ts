import { describe, expect, test } from 'bun:test';
import { alignClauses, clauseKey, compareTexts, diffWords, filterChanges, myers, normalizeText, sideOps, similarity, splitClauses, tokenize } from '../src/diff';

const render = (ops: { type: string; text: string }[]) => ops.map((o) => (o.type === 'equal' ? o.text : o.type === 'insert' ? `{+${o.text.trim()}+}` : `[-${o.text.trim()}-]`)).join('');

describe('normalisation', () => {
  test('smart quotes, ligatures, nbsp, soft hyphens and end-of-line hyphenation', () => {
    expect(normalizeText('The “Client’s” ﬁnal\u00A0notice')).toBe('The "Client\'s" final notice');
    expect(normalizeText('must indem-\nnify the')).toBe('must indemnify the');
    expect(normalizeText('co\u00ADoperate')).toBe('cooperate');
  });
  test('page-number lines are dropped', () => {
    expect(normalizeText('Clause one.\nPage 2 of 9\n- 3 -\n12\nClause two.')).toBe('Clause one.\nClause two.');
  });
});

describe('clause segmentation', () => {
  test('numbered clauses split, wrapped lines join, headings carry a section label', () => {
    const c = splitClauses('5. Liability\n5.1 Each party’s liability is\nlimited to $1,000.\n5.2 No consequential loss.');
    expect(c.map((x) => x.text)).toEqual(['5. Liability', "5.1 Each party's liability is limited to $1,000.", '5.2 No consequential loss.']);
    expect(c[1].number).toBe('5.1');
    expect(c[1].section).toBe('Clause 5 · Liability');
    expect(c[2].section).toBe('Clause 5 · Liability');
  });
  test('(a) / a) / Clause 3 numbering is recognised', () => {
    const c = splitClauses('Intro text.\n(a) first item;\nb) second item;\nClause 3 Payment terms apply.');
    expect(c.map((x) => x.number)).toEqual([null, '(a)', 'b)', 'Clause 3']);
  });
  test('clause key ignores numbering and case', () => {
    expect(clauseKey('7.1 This Agreement')).toBe(clauseKey('8.1 this agreement'));
  });
});

describe('Myers diff', () => {
  test('produces a minimal script that rebuilds both sides', () => {
    const a = 'a b c a b b a'.split(' ');
    const b = 'c b a b a c'.split(' ');
    const s = myers(a, b);
    expect(s.filter((x) => x.type !== 'insert').map((x) => a[x.a])).toEqual(a);
    expect(s.filter((x) => x.type !== 'delete').map((x) => b[x.b])).toEqual(b);
    expect(s.filter((x) => x.type !== 'equal').length).toBe(5);
  });
  test('identical and empty inputs', () => {
    expect(myers([1, 2, 3], [1, 2, 3]).every((x) => x.type === 'equal')).toBe(true);
    expect(myers([], [1, 2]).map((x) => x.type)).toEqual(['insert', 'insert']);
    expect(myers([1], []).map((x) => x.type)).toEqual(['delete']);
  });
  test('tokenize splits trailing punctuation', () => {
    expect(tokenize('within 14 days.')).toEqual(['within', '14', 'days', '.']);
    expect(tokenize('$500,000, or')).toEqual(['$500,000', ',', 'or']);
  });
});

describe('word-level diff', () => {
  test('marks the exact changed words, deletions before insertions', () => {
    const ops = diffWords('The Client must pay within Net 14 of invoice.', 'The Client must pay within Net 60 of invoice.');
    expect(render(ops)).toBe('The Client must pay within Net[-14-]{+60+} of invoice.');
  });
  test('inserted negation', () => {
    expect(render(diffWords('The Supplier shall subcontract.', 'The Supplier shall not subcontract.'))).toBe('The Supplier shall{+not+} subcontract.');
  });
  test('short islands between changes are folded into one phrase', () => {
    const ops = diffWords('vests in the Client on creation', 'remains with the Supplier forever');
    expect(ops.filter((o) => o.type !== 'equal').length).toBe(2);
  });
  test('side views keep only their own changes', () => {
    const ops = diffWords('pay 14 days', 'pay 60 days');
    expect(render(sideOps(ops, 'old'))).toBe('pay[-14-] days');
    expect(render(sideOps(ops, 'new'))).toBe('pay{+60+} days');
  });
});

describe('clause alignment', () => {
  test('similarity is 1 for identical text and low for unrelated text', () => {
    expect(similarity('1. The rent is $10', '2. the rent is $10')).toBe(1);
    expect(similarity('The rent is payable monthly', 'Notices must be in writing')).toBeLessThan(0.2);
  });
  test('edited, added, removed and moved clauses', () => {
    const a = ['1.1 Alpha clause about rent payable monthly.', '1.2 Beta clause about notices in writing.', '1.3 Gamma clause about insurance cover.', '1.4 Delta clause about cleaning.'].join('\n');
    const b = ['1.1 Alpha clause about rent payable weekly.', '1.3 Gamma clause about insurance cover.', '1.4 Delta clause about cleaning.', '1.5 Beta clause about notices in writing.', '1.6 Epsilon brand new clause on parking bays.'].join('\n');
    const r = compareTexts(a, b);
    const kinds = r.changes.filter((c) => c.kind !== 'equal').map((c) => c.kind);
    expect(kinds).toEqual(['modified', 'moved', 'inserted']);
    expect(r.stats.moved).toBe(1);
    expect(r.stats.inserted).toBe(1);
    // moved clause renumbered 1.2 -> 1.5 but unchanged text: no word changes, no risk
    const moved = r.changes.find((c) => c.kind === 'moved')!;
    expect(moved.ops.every((o) => o.type === 'equal')).toBe(true);
    expect(moved.risks).toEqual([]);
  });
  test('removed clause', () => {
    const r = compareTexts('A first point here.\n\nB second point here.\n\nC third point here.', 'A first point here.\n\nC third point here.');
    expect(r.changes.filter((c) => c.kind !== 'equal').map((c) => c.kind)).toEqual(['deleted']);
    expect(r.stats.deletedWords).toBe(4);
  });
  test('renumbering alone is not a change', () => {
    const r = compareTexts('1. Intro\n1.1 Same words here.', '2. Intro\n2.1 Same words here.');
    expect(r.stats.changed).toBe(0);
  });
  test('alignment pairs the most similar clause in a gap', () => {
    const o = splitClauses('6.2 Either party may terminate this Agreement for convenience on 30 days notice.');
    const n = splitClauses('6.2 This Agreement renews automatically for successive terms.\n6.3 The Client may terminate this Agreement for convenience on 30 days notice and pay a fee.');
    const p = alignClauses(o, n);
    expect(p.map((x) => x.kind)).toEqual(['inserted', 'modified']);
  });
  test('identical documents have no changes and 100% similarity', () => {
    const r = compareTexts('Same text.\n\nAnother para.', 'Same text.\n\nAnother para.');
    expect(r.stats.changed).toBe(0);
    expect(r.stats.similarity).toBe(100);
  });
});

describe('filters', () => {
  const r = compareTexts(
    'Fees are $100.\n\nKeep this one.\n\nDrop this clause entirely please.',
    'Fees are $200.\n\nKeep this one.\n\nA new clause about lunch breaks.',
  );
  test('all / risk / additions / deletions', () => {
    expect(filterChanges(r.changes, 'all').length).toBe(3);
    expect(filterChanges(r.changes, 'risk').map((c) => c.newClause?.text)).toEqual(['Fees are $200.']);
    expect(filterChanges(r.changes, 'additions').length).toBe(2);
    expect(filterChanges(r.changes, 'deletions').length).toBe(2);
  });
});
