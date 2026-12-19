/**
 * High-risk legal / commercial change detector (pure, deterministic, no AI).
 * Flags a change when it alters money amounts / fees, percentages, dates / deadlines / payment terms, other numbers,
 * sensitive legal terms (liability, indemnity, termination, IP, governing law, confidentiality, non-compete, auto-renewal,
 * exclusivity, warranties) or flips negation / modality (shall <-> shall not, may <-> must, include <-> exclude ...).
 * It is a reading aid, not legal advice: every clause still needs a human read.
 */
import type { ChangeKind, DiffOp } from './diff';

export type RiskCategory =
  | 'money'
  | 'percentage'
  | 'date'
  | 'number'
  | 'liability'
  | 'indemnity'
  | 'termination'
  | 'ip'
  | 'governing-law'
  | 'confidentiality'
  | 'non-compete'
  | 'auto-renewal'
  | 'payment'
  | 'modality';

export interface RiskFlag {
  category: RiskCategory;
  label: string;
  /** Human-readable before → after, or the term affected. */
  detail: string;
}

export const RISK_LABELS: Record<RiskCategory, string> = {
  money: 'Dollar amount / fee',
  percentage: 'Percentage',
  date: 'Date / deadline',
  number: 'Number changed',
  liability: 'Liability',
  indemnity: 'Indemnity',
  termination: 'Termination',
  ip: 'Intellectual property',
  'governing-law': 'Governing law / jurisdiction',
  confidentiality: 'Confidentiality',
  'non-compete': 'Non-compete / restraint',
  'auto-renewal': 'Auto-renewal',
  payment: 'Payment terms',
  modality: 'Obligation flip',
};

// ---------------------------------------------------------------------------------------------------------------
// Value extractors

const MONEY_RE = /(?:(?:A|AU|US|NZ|C|S)?\$|AUD\s?|USD\s?|NZD\s?|€|£)\s?\d(?:[\d,]*\d)?(?:\.\d+)?(?:\s?(?:k|m|bn|million|thousand|billion)\b)?|\b\d(?:[\d,]*\d)?(?:\.\d+)?\s?(?:dollars|AUD|USD)\b/gi;
const PERCENT_RE = /\b\d+(?:\.\d+)?\s?(?:%|per\s?cent\b|percent\b)/gi;
const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_RE = new RegExp(
  [
    `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+\\d{4}\\b`,
    `\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`,
    '\\b\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b',
    '\\b\\d{4}-\\d{2}-\\d{2}\\b',
    '\\b(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|thirty|sixty|ninety)\\s*(?:\\(\\d+\\)\\s*)?(?:business\\s+|calendar\\s+|working\\s+|clear\\s+)?(?:days?|weeks?|months?|years?)\\b',
    '\\bnet\\s?\\d{1,3}\\b',
  ].join('|'),
  'gi',
);
const NUMBER_RE = /\b\d[\d,]*(?:\.\d+)?\b/g;

function matches(re: RegExp, text: string): string[] {
  return [...text.matchAll(new RegExp(re.source, re.flags))].map((m) => m[0].replace(/\s+/g, ' ').trim());
}

function multisetDiff(a: string[], b: string[]): { removed: string[]; added: string[] } {
  const norm = (s: string) => s.toLowerCase().replace(/[\s,]/g, '');
  const left = [...b];
  const removed: string[] = [];
  for (const x of a) {
    const i = left.findIndex((y) => norm(y) === norm(x));
    if (i >= 0) left.splice(i, 1);
    else removed.push(x);
  }
  return { removed, added: left };
}

function beforeAfter(removed: string[], added: string[]): string {
  const r = removed.join(', ');
  const a = added.join(', ');
  if (r && a) return `${r} → ${a}`;
  if (a) return `added ${a}`;
  return `removed ${r}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Legal terms

interface TermRule {
  category: RiskCategory;
  re: RegExp;
  /** Only flag when the changed words themselves match (too common to flag on clause context alone). */
  changeOnly?: boolean;
}

export const TERM_RULES: TermRule[] = [
  { category: 'liability', re: /\bliabilit(?:y|ies)\b|\bliable\b|\bconsequential loss\b|\bcap(?:ped)? on liability\b|\blimitation of liability\b/i },
  { category: 'indemnity', re: /\bindemni(?:ty|ties|fy|fies|fied|fication)\b|\bhold harmless\b/i },
  { category: 'termination', re: /\bterminat(?:e|es|ed|ion|ing)\b|\bend this (?:agreement|lease|contract)\b/i },
  { category: 'ip', re: /\bintellectual property\b|\b(?:IP|IPR)\b|\bcopyright\b|\bmoral rights\b|\b(?:vests?|vesting) in\b|\bownership of (?:the )?(?:deliverables|work product|materials)\b|\bassign(?:s|ed|ment)? (?:all )?(?:right|title)/i },
  { category: 'governing-law', re: /\bgoverning law\b|\bgoverned by the laws?\b|\blaws of (?:the )?(?:state of )?[A-Z][a-z]+|\bjurisdiction\b|\bcourts of\b|\bvenue\b|\barbitrat(?:ion|or)\b/i },
  { category: 'confidentiality', re: /\bconfidential(?:ity)?\b|\bnon-disclosure\b|\bdisclos(?:e|ure|ed)\b|\btrade secrets?\b/i },
  { category: 'non-compete', re: /\bnon-?compet(?:e|ition)\b|\bnon-?solicit(?:ation)?\b|\bsolicit(?:s|ing|ation)?\b|\bpoach(?:ing)?\b|\brestraint of trade\b|\brestrictive covenants?\b|\bexclusivity\b/i },
  { category: 'auto-renewal', re: /\bauto(?:matic(?:ally)?)?[- ]?renew(?:s|al|ed)?\b|\brenew(?:s|ed)? automatically\b|\bevergreen\b|\bsuccessive (?:renewal )?(?:terms?|periods?)\b/i },
  { category: 'payment', re: /\bpayment terms?\b|\binvoices?\b|\bpayable\b|\blate (?:payment|fee)s?\b|\bnet\s?\d{1,3}\b|\brent\b|\bescalat(?:e|ion)\b|\bbank guarantee\b|\bdeposit\b/i },
  { category: 'payment', re: /\bfees?\b|\brates?\b|\bcharges?\b|\bprices?\b/i, changeOnly: true },
];

// ---------------------------------------------------------------------------------------------------------------
// Negation / modality flips

/** Ordered: longer phrases first so "shall not" is not counted as "shall". */
const MODAL_PHRASES = [
  "shall not", "will not", "won't", "must not", "may not", "cannot", "can not", "is not", "are not", "does not", "do not", 'need not', 'not',
  'shall', 'will', 'must', 'may', 'should', 'can', 'is required to', 'is entitled to', 'at its discretion', 'sole discretion',
  'includes', 'include', 'including', 'included', 'excludes', 'exclude', 'excluding', 'excluded', 'unless', 'except', 'provided that',
  'and', 'or', 'before', 'after', 'no later than', 'at least', 'at most', 'up to', 'minimum', 'maximum', 'exclusive', 'non-exclusive',
];

const MODAL_RE = new RegExp(`\\b(?:${MODAL_PHRASES.map((p) => p.replace(/[-']/g, (c) => `\\${c}`).replace(/ /g, '\\s+')).join('|')})\\b`, 'gi');

/** Words whose swap flips meaning. Pairs are symmetric. */
const FLIPS: [string, string][] = [
  ['shall', 'shall not'],
  ['will', 'will not'],
  ['must', 'must not'],
  ['may', 'may not'],
  ['can', 'cannot'],
  ['is', 'is not'],
  ['does', 'does not'],
  ['may', 'must'],
  ['may', 'shall'],
  ['may', 'will'],
  ['should', 'must'],
  ['should', 'shall'],
  ['include', 'exclude'],
  ['includes', 'excludes'],
  ['including', 'excluding'],
  ['included', 'excluded'],
  ['and', 'or'],
  ['before', 'after'],
  ['at least', 'at most'],
  ['minimum', 'maximum'],
  ['exclusive', 'non-exclusive'],
];

function modalTokens(text: string): string[] {
  return [...text.matchAll(MODAL_RE)].map((m) => m[0].toLowerCase().replace(/\s+/g, ' ').replace("won't", 'will not').replace('can not', 'cannot'));
}

const AUX = /\b(shall|will|must|may|is|are|does|do|need|can|would|should)\s*$/i;

/** Finds negation / modality flips in a change: swapped modal words, or "not" added / removed after an obligation word. */
export function detectModalityFlips(ops: DiffOp[], oldText: string, newText: string): string[] {
  const out: string[] = [];
  const deleted = ops.filter((o) => o.type === 'delete').map((o) => o.text).join(' ');
  const inserted = ops.filter((o) => o.type === 'insert').map((o) => o.text).join(' ');
  const del = modalTokens(deleted);
  const ins = modalTokens(inserted);
  for (const [a, b] of FLIPS) {
    if (del.includes(a) && ins.includes(b)) out.push(`${a} → ${b}`);
    else if (del.includes(b) && ins.includes(a)) out.push(`${b} → ${a}`);
  }
  const OBLIG = new Set(['shall', 'shall not', 'will', 'will not', 'must', 'must not', 'may', 'may not', 'should', 'can', 'cannot', 'need not', 'is required to', 'is entitled to']);
  const dO = del.filter((x) => OBLIG.has(x));
  const iO = ins.filter((x) => OBLIG.has(x));
  if (!out.length && dO.length && iO.length && dO[0] !== iO[0]) out.push(`${dO[0]} → ${iO[0]}`);
  // "shall [not] pay": a bare "not" inserted or deleted right after an auxiliary that stayed the same.
  for (const [i, op] of ops.entries()) {
    if (op.type === 'equal' || !/^\s*not\b/i.test(op.text)) continue;
    let j = i - 1;
    while (j >= 0 && ops[j].type !== 'equal') j--;
    const aux = j >= 0 ? AUX.exec(ops[j].text) : null;
    if (aux) {
      const w = aux[1].toLowerCase();
      out.push(op.type === 'insert' ? `${w} → ${w} not` : `${w} not → ${w}`);
    }
  }
  if (!out.length) {
    const neg = (t: string) => modalTokens(t).filter((x) => x === 'not' || / not$/.test(x) || x === 'cannot').length;
    if (neg(oldText) !== neg(newText) && /\bnot\b|cannot|n't\b/i.test(deleted + ' ' + inserted)) out.push(neg(newText) > neg(oldText) ? 'negation added ("not")' : 'negation removed ("not")');
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------------------------------------------

export interface RiskInput {
  kind: ChangeKind;
  ops: DiffOp[];
  oldText: string;
  newText: string;
}

/** All risk flags for one changed clause. Deduplicated by category + detail. */
export function detectRisks(input: RiskInput): RiskFlag[] {
  const { kind, ops, oldText, newText } = input;
  const deleted = ops.filter((o) => o.type === 'delete').map((o) => o.text).join(' ');
  const inserted = ops.filter((o) => o.type === 'insert').map((o) => o.text).join(' ');
  const flags: RiskFlag[] = [];
  const add = (category: RiskCategory, detail: string) => {
    if (!flags.some((f) => f.category === category && f.detail === detail)) flags.push({ category, label: RISK_LABELS[category], detail });
  };
  // Movement alone (identical text in a new place) is not a substantive change.
  if (kind === 'moved' && !deleted && !inserted) return flags;
  if (!/[A-Za-z0-9$%]/.test(deleted + inserted)) return flags;

  // Numbers: compare the whole clause before and after, so "$500,000" → "$50,000" reads as one change.
  const money = multisetDiff(matches(MONEY_RE, oldText), matches(MONEY_RE, newText));
  if (money.removed.length || money.added.length) add('money', beforeAfter(money.removed, money.added));
  const pct = multisetDiff(matches(PERCENT_RE, oldText), matches(PERCENT_RE, newText));
  if (pct.removed.length || pct.added.length) add('percentage', beforeAfter(pct.removed, pct.added));
  const dates = multisetDiff(matches(DATE_RE, oldText), matches(DATE_RE, newText));
  if (dates.removed.length || dates.added.length) add('date', beforeAfter(dates.removed, dates.added));
  if (!flags.length) {
    const strip = (t: string) => t.replace(new RegExp(MONEY_RE.source, 'gi'), ' ').replace(new RegExp(PERCENT_RE.source, 'gi'), ' ').replace(new RegExp(DATE_RE.source, 'gi'), ' ').replace(/^\s*\S*\d[\d.]*\.?\s/, ' ');
    const nums = multisetDiff(matches(NUMBER_RE, strip(oldText)), matches(NUMBER_RE, strip(newText)));
    if ((nums.removed.length || nums.added.length) && /\d/.test(deleted + inserted)) add('number', beforeAfter(nums.removed, nums.added));
  }

  // Legal terms: the changed words mention the term, or the clause itself is about it.
  const changedText = `${deleted} ${inserted}`;
  const clauseText = kind === 'inserted' ? newText : kind === 'deleted' ? oldText : `${oldText} ${newText}`;
  for (const rule of TERM_RULES) {
    const inChange = rule.re.test(changedText);
    const inClause = !rule.changeOnly && rule.re.test(clauseText);
    if (!inChange && !inClause) continue;
    const m = (changedText.match(rule.re) ?? clauseText.match(rule.re))![0].toLowerCase().replace(/\s+/g, ' ');
    if (kind === 'inserted') add(rule.category, `clause added: "${m}"`);
    else if (kind === 'deleted') add(rule.category, `clause removed: "${m}"`);
    else add(rule.category, `${m}: ${editSummary(ops)}`);
  }

  if (kind === 'modified' || kind === 'moved') for (const flip of detectModalityFlips(ops, oldText, newText)) add('modality', flip);
  return flags;
}

function clip(t: string, n = 70): string {
  const s = t.replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Each edit in a clause as 'old → new', '+added', '−removed', joined with "; " and clipped. */
export function editSummary(ops: DiffOp[], max = 140): string {
  const parts: string[] = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.type === 'equal') continue;
    if (op.type === 'delete' && ops[i + 1]?.type === 'insert') {
      parts.push(`"${clip(op.text, 50)}" → "${clip(ops[i + 1].text, 50)}"`);
      i++;
    } else parts.push(`${op.type === 'insert' ? 'added' : 'removed'} "${clip(op.text, 60)}"`);
  }
  return clip(parts.join('; '), max);
}

/** '"14" → "60"', 'added "not"', 'removed "and its affiliates"'. */
export function quoteEdit(deleted: string, inserted: string): string {
  const d = clip(deleted);
  const i = clip(inserted);
  if (d && i) return `"${d}" → "${i}"`;
  if (i) return `added "${i}"`;
  return `removed "${d}"`;
}

/** Short tag list for a change, e.g. ["Liability", "Dollar amount / fee"]. */
export function riskTags(flags: RiskFlag[]): string[] {
  return [...new Set(flags.map((f) => f.label))];
}
