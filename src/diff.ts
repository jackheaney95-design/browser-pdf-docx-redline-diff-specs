/**
 * DiffDrop redline engine (pure TypeScript, no DOM, no network).
 *
 *  1. normalizeText: smart quotes, ligatures, non-breaking spaces, end-of-line hyphenation, page-number lines.
 *  2. splitClauses: one block per paragraph / numbered clause.
 *  3. alignClauses: Myers LCS on normalised clause keys, then similarity pairing of the unmatched clauses between anchors
 *     (= edited clauses), then move detection (a deleted clause that reappears elsewhere).
 *  4. diffWords: Myers O(ND) diff on word tokens inside each edited clause.
 *  5. Each change is scanned by the high-risk detector (./risk.ts).
 */
import { detectRisks, type RiskFlag } from './risk';

export type OpType = 'equal' | 'insert' | 'delete';
export interface DiffOp {
  type: OpType;
  text: string;
}

export type ChangeKind = 'equal' | 'modified' | 'inserted' | 'deleted' | 'moved';

export interface Clause {
  /** 0-based index in its document. */
  index: number;
  /** Clause number as written ("4.2", "(b)", "12."), if the paragraph starts with one. */
  number: string | null;
  text: string;
  /** Nearest preceding numbered heading, e.g. "Clause 2 · Liability" (for labels). */
  section: string | null;
}

export interface ClauseChange {
  id: number;
  kind: ChangeKind;
  oldClause: Clause | null;
  newClause: Clause | null;
  /** Word-level ops; for inserted / deleted clauses one op covering the whole clause. */
  ops: DiffOp[];
  insertedWords: number;
  deletedWords: number;
  risks: RiskFlag[];
  /** Label used in the jump-to-change sidebar ("Clause 4.2", "Paragraph 7"). */
  label: string;
}

export interface DiffStats {
  clausesOld: number;
  clausesNew: number;
  changed: number;
  modified: number;
  inserted: number;
  deleted: number;
  moved: number;
  insertedWords: number;
  deletedWords: number;
  highRisk: number;
  /** Share of the new document's words left unchanged, 0..100. */
  similarity: number;
}

export interface DiffResult {
  changes: ClauseChange[];
  stats: DiffStats;
}

// ---------------------------------------------------------------------------------------------------------------
// Normalisation and segmentation

const LIGATURES: Record<string, string> = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };

/** Normalises text extracted from PDF / DOCX / TXT so formatting noise doesn't show up as changes. */
export function normalizeText(raw: string): string {
  let s = raw.replace(/\r\n?/g, '\n');
  s = s.replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c);
  s = s.replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"');
  s = s.replace(/[\u00A0\u2007\u202F\u2009\u200A\u2002\u2003]/g, ' ').replace(/[\u200B\u200C\u200D\uFEFF\u00AD]/g, '');
  s = s.replace(/[\u2010\u2011]/g, '-');
  s = s.replace(/\t/g, ' ');
  // Words broken with a hyphen at the end of a line ("indem-\nnify") are rejoined; real compound hyphens before a capital are kept.
  s = s.replace(/([a-z])-\n\s*([a-z])/g, '$1$2');
  const lines = s.split('\n').map((l) => l.replace(/ {2,}/g, ' ').trim());
  // Lone page numbers and "Page 3 of 9" lines are layout, not content.
  const kept = lines.filter((l) => !/^(page\s+)?\d{1,4}(\s+of\s+\d{1,4})?$/i.test(l) && !/^-\s*\d{1,4}\s*-$/.test(l));
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const CLAUSE_NO_RE = /^((?:clause|section|article|schedule)\s+\d+[A-Za-z]?(?:\.\d+)*\.?|\d+(?:\.\d+)*\.?|\([a-z]{1,4}\)|\([0-9]{1,3}\)|[a-z]\)|[ivx]{1,5}\))(?=\s)/i;

export function clauseNumber(text: string): string | null {
  const m = CLAUSE_NO_RE.exec(text.trim());
  return m ? m[1] : null;
}

/** True when a line looks like the start of a new clause / list item rather than a wrapped continuation. */
function startsBlock(line: string): boolean {
  return CLAUSE_NO_RE.test(line) || /^[•\-*–—]\s/.test(line) || /^#{1,6}\s/.test(line);
}

/**
 * Paragraphs / clauses. Blank lines always split. Single newlines split when the next line starts a numbered clause or
 * bullet, or the current line is a short heading (no closing punctuation); otherwise wrapped lines are joined.
 */
export function splitClauses(text: string): Clause[] {
  const norm = normalizeText(text);
  const blocks: string[] = [];
  for (const para of norm.split(/\n\s*\n/)) {
    let cur = '';
    for (const line of para.split('\n')) {
      if (!line) continue;
      const heading =
        cur && cur.length < 70 && cur.split(' ').length <= 8 && !/[.;:,]$/.test(cur) && /^[A-Z0-9"(]/.test(cur) && /^[A-Z0-9"(•\-*]/.test(line) && !/\s(and|or|the|of|to|a|an|in|is|are|be|by|for|with)$/i.test(cur);
      if (cur && ((startsBlock(line) && !/^[a-z]/.test(line)) || heading || (startsBlock(line) && /[.;:]$/.test(cur)))) {
        blocks.push(cur);
        cur = line;
      } else cur = cur ? `${cur} ${line}` : line;
    }
    if (cur) blocks.push(cur);
  }
  let section: string | null = null;
  return blocks.map((raw, index) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    const number = clauseNumber(text);
    if (number && /^(?:clause|section|article|schedule|\d)/i.test(number)) {
      const title = text.slice(number.length).trim();
      const n = number.replace(/\.$/, '');
      if (title.length <= 60 && !/[.;:]$/.test(title) && title.split(' ').length <= 8)
        section = `${/^(clause|section|article|schedule)/i.test(n) ? n : `Clause ${n}`} · ${title}`;
    }
    return { index, number, text, section };
  });
}

/** Comparison key: case-folded, whitespace-collapsed, clause number removed (renumbering alone is not a change). */
export function clauseKey(text: string): string {
  const t = text.trim();
  const n = clauseNumber(t);
  return (n ? t.slice(n.length) : t).toLowerCase().replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------------------------------------------
// Tokenising and Myers diff

/** Word tokens: runs of non-space characters, with trailing punctuation kept as its own token so "days." ~ "days". */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const w of text.split(/\s+/)) {
    if (!w) continue;
    const m = /^(.*?[^.,;:!?)\]"'])?([.,;:!?)\]"']+)$/.exec(w);
    if (m && m[1]) {
      out.push(m[1]);
      out.push(m[2]);
    } else out.push(w);
  }
  return out;
}

/**
 * Myers O((N+M)·D) shortest edit script on two arrays. Returns ops in order. Common prefix / suffix are trimmed first.
 * `eq` compares two items. Falls back to delete-all / insert-all if D exceeds maxD (keeps huge rewrites fast).
 */
export function myers<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y, maxD = 4000): { type: OpType; a: number; b: number }[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && eq(a[pre], b[pre])) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && eq(a[a.length - 1 - suf], b[b.length - 1 - suf])) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const N = A.length;
  const M = B.length;
  const mid: { type: OpType; a: number; b: number }[] = [];
  if (N === 0 || M === 0) {
    for (let i = 0; i < N; i++) mid.push({ type: 'delete', a: pre + i, b: -1 });
    for (let j = 0; j < M; j++) mid.push({ type: 'insert', a: -1, b: pre + j });
  } else {
    const max = Math.min(N + M, maxD);
    const off = max + 1;
    const v = new Int32Array(2 * max + 3);
    const trace: Int32Array[] = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < N && y < M && eq(A[x], B[y])) {
          x++;
          y++;
        }
        v[off + k] = x;
        if (x >= N && y >= M) {
          found = d;
          break;
        }
      }
    }
    if (found < 0) {
      for (let i = 0; i < N; i++) mid.push({ type: 'delete', a: pre + i, b: -1 });
      for (let j = 0; j < M; j++) mid.push({ type: 'insert', a: -1, b: pre + j });
    } else {
      // Backtrack through the saved V arrays.
      let x = N;
      let y = M;
      const rev: { type: OpType; a: number; b: number }[] = [];
      for (let d = found; d > 0; d--) {
        const vd = trace[d];
        const k = x - y;
        const prevK = k === -d || (k !== d && vd[off + k - 1] < vd[off + k + 1]) ? k + 1 : k - 1;
        const prevX = vd[off + prevK];
        const prevY = prevX - prevK;
        while (x > prevX && y > prevY) {
          rev.push({ type: 'equal', a: pre + x - 1, b: pre + y - 1 });
          x--;
          y--;
        }
        if (x === prevX) rev.push({ type: 'insert', a: -1, b: pre + y - 1 });
        else rev.push({ type: 'delete', a: pre + x - 1, b: -1 });
        x = prevX;
        y = prevY;
      }
      while (x > 0 && y > 0) {
        rev.push({ type: 'equal', a: pre + x - 1, b: pre + y - 1 });
        x--;
        y--;
      }
      mid.push(...rev.reverse());
    }
  }
  const out: { type: OpType; a: number; b: number }[] = [];
  for (let i = 0; i < pre; i++) out.push({ type: 'equal', a: i, b: i });
  out.push(...mid);
  for (let i = 0; i < suf; i++) out.push({ type: 'equal', a: a.length - suf + i, b: b.length - suf + i });
  return out;
}

const NO_SPACE_BEFORE = /^[.,;:!?)\]"']+$/;

function joinTokens(tokens: string[], leading: boolean): string {
  let s = '';
  for (const [i, t] of tokens.entries()) s += (i === 0 && !leading) || NO_SPACE_BEFORE.test(t) ? t : ` ${t}`;
  return s;
}

/**
 * Word-level diff of two strings. Adjacent ops of the same type are merged; deletions are placed before insertions
 * inside a replaced run, which is how redlines are conventionally read.
 */
export function diffWords(oldText: string, newText: string): DiffOp[] {
  const a = tokenize(oldText);
  const b = tokenize(newText);
  const script = myers(a, b);
  // Group into runs; inside each non-equal run collect deletions then insertions.
  const ops: DiffOp[] = [];
  let first = true;
  const push = (type: OpType, toks: string[]) => {
    if (!toks.length) return;
    const text = joinTokens(toks, !first);
    first = false;
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += text;
    else ops.push({ type, text });
  };
  let i = 0;
  while (i < script.length) {
    if (script[i].type === 'equal') {
      const eqToks: string[] = [];
      while (i < script.length && script[i].type === 'equal') eqToks.push(b[script[i++].b]);
      push('equal', eqToks);
    } else {
      const del: string[] = [];
      const ins: string[] = [];
      while (i < script.length && script[i].type !== 'equal') {
        const s = script[i++];
        if (s.type === 'delete') del.push(a[s.a]);
        else ins.push(b[s.b]);
      }
      push('delete', del);
      // An insertion that directly follows a deletion starts its own word (needs a leading space for display).
      push('insert', ins);
    }
  }
  return cleanupOps(ops);
}

/** Merges tiny equal islands ("the", "a") sandwiched between changes, so redlines read as phrases, not confetti. */
function cleanupOps(ops: DiffOp[]): DiffOp[] {
  type Run = { eq: string } | { del: string; ins: string };
  const runs: Run[] = [];
  for (const op of ops) {
    const last = runs[runs.length - 1];
    if (op.type === 'equal') {
      if (last && 'eq' in last) last.eq += op.text;
      else runs.push({ eq: op.text });
    } else {
      const run = last && 'del' in last ? last : (runs.push({ del: '', ins: '' }), runs[runs.length - 1] as { del: string; ins: string });
      if (op.type === 'delete') run.del += op.text;
      else run.ins += op.text;
    }
  }
  const merged: Run[] = [];
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    const prev = merged[merged.length - 1];
    const next = runs[i + 1];
    if ('eq' in r && prev && 'del' in prev && next && 'del' in next && /^\s*[A-Za-z]{1,3}\s*$/.test(r.eq)) {
      prev.del += r.eq + next.del;
      prev.ins += r.eq + next.ins;
      i++;
      continue;
    }
    merged.push('eq' in r ? { eq: r.eq } : { del: r.del, ins: r.ins });
  }
  const out: DiffOp[] = [];
  for (const r of merged) {
    if ('eq' in r) out.push({ type: 'equal', text: r.eq });
    else {
      if (r.del) out.push({ type: 'delete', text: r.del });
      if (r.ins) out.push({ type: 'insert', text: r.del && !/^\s/.test(r.ins) ? ` ${r.ins}` : r.ins });
    }
  }
  return out;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter((w) => /[A-Za-z0-9$%]/.test(w)).length;
}

// ---------------------------------------------------------------------------------------------------------------
// Clause alignment

/** Dice similarity of word sets (case-folded, clause number and punctuation stripped), 0..1. */
export function similarity(a: string, b: string): number {
  const set = (s: string) =>
    new Set(
      clauseKey(s)
        .replace(/(\d)[.,](\d)/g, '$1\u0000$2')
        .replace(/[^a-z0-9$%\u0000\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean),
    );
  const A = set(a);
  const B = set(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return (2 * inter) / (A.size + B.size);
}

interface Pairing {
  kind: ChangeKind;
  o: number;
  n: number;
}

const PAIR_THRESHOLD = 0.5;
const MOVE_THRESHOLD = 0.7;

function pairScore(o: Clause, n: Clause): number {
  const sameNo = !!n.number && o.number === n.number && !/^\d+\.?$/.test(n.number);
  return similarity(o.text, n.text) + (sameNo ? 0.15 : 0);
}

/**
 * Pairs the deleted and inserted clauses of one gap between unchanged anchors: a weighted, non-crossing alignment that
 * maximises total similarity (pairs below PAIR_THRESHOLD are left as deleted / inserted). Output keeps reading order.
 */
function pairGap(oldC: Clause[], newC: Clause[], dels: number[], ins: number[]): Pairing[] {
  const D = dels.length;
  const I = ins.length;
  const out: Pairing[] = [];
  if (!D || !I || D * I > 250_000) {
    for (const o of dels) out.push({ kind: 'deleted', o, n: -1 });
    for (const n of ins) out.push({ kind: 'inserted', o: -1, n });
    return out;
  }
  const score = (d: number, i: number) => pairScore(oldC[dels[d]], newC[ins[i]]);
  const dp: Float64Array[] = Array.from({ length: D + 1 }, () => new Float64Array(I + 1));
  const sc: Float64Array[] = Array.from({ length: D }, (_, d) => Float64Array.from({ length: I }, (_, i) => score(d, i)));
  for (let d = 1; d <= D; d++)
    for (let i = 1; i <= I; i++) {
      const s = sc[d - 1][i - 1];
      dp[d][i] = Math.max(dp[d - 1][i], dp[d][i - 1], s >= PAIR_THRESHOLD ? dp[d - 1][i - 1] + s : -1);
    }
  const rev: Pairing[] = [];
  let d = D;
  let i = I;
  while (d > 0 || i > 0) {
    if (d > 0 && i > 0 && sc[d - 1][i - 1] >= PAIR_THRESHOLD && dp[d][i] === dp[d - 1][i - 1] + sc[d - 1][i - 1]) {
      rev.push({ kind: 'modified', o: dels[d - 1], n: ins[i - 1] });
      d--;
      i--;
    } else if (i > 0 && (d === 0 || dp[d][i] === dp[d][i - 1])) {
      rev.push({ kind: 'inserted', o: -1, n: ins[i - 1] });
      i--;
    } else {
      rev.push({ kind: 'deleted', o: dels[d - 1], n: -1 });
      d--;
    }
  }
  return rev.reverse();
}

/** Aligns two clause lists into ordered pairings (o / n are indexes or -1). */
export function alignClauses(oldC: Clause[], newC: Clause[]): Pairing[] {
  const ka = oldC.map((c) => clauseKey(c.text));
  const kb = newC.map((c) => clauseKey(c.text));
  const script = myers(ka, kb);
  const out: Pairing[] = [];
  let i = 0;
  while (i < script.length) {
    if (script[i].type === 'equal') {
      out.push({ kind: 'equal', o: script[i].a, n: script[i].b });
      i++;
      continue;
    }
    const dels: number[] = [];
    const ins: number[] = [];
    while (i < script.length && script[i].type !== 'equal') {
      if (script[i].type === 'delete') dels.push(script[i].a);
      else ins.push(script[i].b);
      i++;
    }
    out.push(...pairGap(oldC, newC, dels, ins));
  }
  // Move detection: a deleted clause that closely matches an inserted clause elsewhere becomes one "moved" change at the new position.
  const insertedIdx = out.map((p, idx) => (p.kind === 'inserted' ? idx : -1)).filter((x) => x >= 0);
  const drop = new Set<number>();
  for (const [idx, p] of out.entries()) {
    if (p.kind !== 'deleted') continue;
    let best = -1;
    let bestSim = MOVE_THRESHOLD;
    for (const j of insertedIdx) {
      if (out[j].kind !== 'inserted') continue;
      const s = similarity(oldC[p.o].text, newC[out[j].n].text);
      if (s >= bestSim) {
        bestSim = s;
        best = j;
      }
    }
    if (best >= 0) {
      out[best] = { kind: 'moved', o: p.o, n: out[best].n };
      drop.add(idx);
    }
  }
  return out.filter((_, idx) => !drop.has(idx));
}

function labelFor(c: Clause | null, other: Clause | null): string {
  const ref = c ?? other;
  if (!ref) return 'Paragraph';
  const n = ref.number?.replace(/\.$/, '');
  if (n && /^(clause|section|article|schedule)/i.test(n)) return n;
  if (n && /^\d/.test(n)) {
    const sec = ref.section ? /^Clause (\S+) · (.+)$/.exec(ref.section) : null;
    if (sec && sec[1] === n) return ref.section!;
    return sec && n.startsWith(`${sec[1]}.`) ? `Clause ${n} · ${sec[2]}` : `Clause ${n}`;
  }
  if (ref.section) return ref.section;
  return n ? `Clause ${n}` : `Paragraph ${ref.index + 1}`;
}

/** Word diff of two paired clauses. Clause numbers are compared separately so renumbering alone isn't a change. */
export function diffClause(o: Clause, n: Clause): DiffOp[] {
  if (o.number && n.number) {
    const body = diffWords(o.text.slice(o.number.length).trim(), n.text.slice(n.number.length).trim());
    if (body[0]?.type === 'equal') body[0] = { type: 'equal', text: `${n.number} ${body[0].text}` };
    else {
      if (body[0]) body[0] = { ...body[0], text: ` ${body[0].text.trimStart()}` };
      body.unshift({ type: 'equal', text: n.number });
    }
    return body;
  }
  return diffWords(o.text, n.text);
}

/** Full comparison of two documents' text. */
export function compareTexts(oldText: string, newText: string): DiffResult {
  const oldC = splitClauses(oldText);
  const newC = splitClauses(newText);
  const pairs = alignClauses(oldC, newC);
  const changes: ClauseChange[] = [];
  let id = 0;
  for (const p of pairs) {
    const o = p.o >= 0 ? oldC[p.o] : null;
    const n = p.n >= 0 ? newC[p.n] : null;
    let ops: DiffOp[];
    if (p.kind === 'equal') ops = [{ type: 'equal', text: n!.text }];
    else if (p.kind === 'inserted') ops = [{ type: 'insert', text: n!.text }];
    else if (p.kind === 'deleted') ops = [{ type: 'delete', text: o!.text }];
    else ops = diffClause(o!, n!);
    let kind = p.kind;
    // Equal-by-key but textually different (e.g. only renumbered or re-cased) is still shown as equal.
    if (kind === 'moved' && ops.every((x) => x.type === 'equal')) ops = [{ type: 'equal', text: n!.text }];
    if (kind === 'modified' && ops.every((x) => x.type === 'equal')) kind = 'equal';
    const insertedWords = ops.filter((x) => x.type === 'insert').reduce((s, x) => s + wordCount(x.text), 0);
    const deletedWords = ops.filter((x) => x.type === 'delete').reduce((s, x) => s + wordCount(x.text), 0);
    const risks = kind === 'equal' ? [] : detectRisks({ kind, ops, oldText: o?.text ?? '', newText: n?.text ?? '' });
    changes.push({ id: id++, kind, oldClause: o, newClause: n, ops, insertedWords, deletedWords, risks, label: labelFor(n, o) });
  }
  const changed = changes.filter((c) => c.kind !== 'equal');
  const newWords = newC.reduce((s, c) => s + wordCount(c.text), 0);
  const insertedWords = changed.reduce((s, c) => s + c.insertedWords, 0);
  const stats: DiffStats = {
    clausesOld: oldC.length,
    clausesNew: newC.length,
    changed: changed.length,
    modified: changed.filter((c) => c.kind === 'modified').length,
    inserted: changed.filter((c) => c.kind === 'inserted').length,
    deleted: changed.filter((c) => c.kind === 'deleted').length,
    moved: changed.filter((c) => c.kind === 'moved').length,
    insertedWords,
    deletedWords: changed.reduce((s, c) => s + c.deletedWords, 0),
    highRisk: changed.filter((c) => c.risks.length > 0).length,
    similarity: newWords ? Math.max(0, Math.round(((newWords - insertedWords) / newWords) * 100)) : oldC.length ? 0 : 100,
  };
  return { changes, stats };
}

export type ChangeFilter = 'all' | 'risk' | 'additions' | 'deletions';

/** Sidebar / view filter. Unchanged clauses are never "changes". */
export function filterChanges(changes: ClauseChange[], filter: ChangeFilter): ClauseChange[] {
  const changed = changes.filter((c) => c.kind !== 'equal');
  if (filter === 'risk') return changed.filter((c) => c.risks.length > 0);
  if (filter === 'additions') return changed.filter((c) => c.insertedWords > 0 || c.kind === 'inserted');
  if (filter === 'deletions') return changed.filter((c) => c.deletedWords > 0 || c.kind === 'deleted');
  return changed;
}

/** Old-side and new-side views of a change's ops (for side-by-side rendering). */
export function sideOps(ops: DiffOp[], side: 'old' | 'new'): DiffOp[] {
  return ops.filter((o) => o.type === 'equal' || (side === 'old' ? o.type === 'delete' : o.type === 'insert'));
}
