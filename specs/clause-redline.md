# Clause-aware redline

Implemented in [`src/diff.ts`](../src/diff.ts).

## 1. Normalise
- Smart quotes become straight quotes; ligatures (ﬁ, ﬂ) are expanded; NBSP becomes a space; soft hyphens are removed.
- End-of-line hyphenation is re-joined: `indem-\nnify` becomes `indemnify`.
- Stand-alone page-number lines (`Page 3 of 9`, `- 4 -`) are dropped, so pagination never shows up as a change.

## 2. Split into clauses
A new clause starts when any of these hold:
- the line starts with a clause number: `12`, `5.1`, `5.1.2.`, `Clause 7`, `Section 3A`, `Article 2`, `Schedule 1`, `(a)`, `(iv)`, `a)`;
- the line looks like a short heading: under 70 characters and at most 8 words, with no closing punctuation, followed by a line starting with an uppercase letter, digit or bullet, and not ending in a function word ("the", "of", "and" …);
- a block-start line follows a line ending in `.`, `;` or `:`.

Lowercase-initial lines continue the previous clause, so wrapped PDF lines are not split. The most recent short heading is kept as the clause's `section`, which gives labels like `Clause 5.1 · Liability`.

## 3. Align clauses
- `clauseKey` = the clause text without its number, lowercased and with whitespace collapsed. **Renumbering alone is never reported as a change.**
- Myers LCS on clause keys gives the unchanged anchors.
- Between two anchors, deleted and inserted clauses are paired by a weighted, non-crossing dynamic programme. The weight is the Dice similarity of the two clauses' word sets (numbers like `1,500` kept whole), plus a 0.15 bonus for the same clause number. Pairs below **0.5** stay as a separate deletion and insertion.
- Paired clauses become `modified`. An unpaired deletion and an unpaired insertion anywhere in the document with similarity ≥ **0.7** become one `moved` change (with any edits inside it).

## 4. Diff words inside a clause
- Tokens are words, numbers (`$1,500.00`, `12.5%`) and punctuation, each with its whitespace kept.
- Myers O(ND) diff, then a tiny equal island (a single 1–3 letter word such as "the" or "a") between two edits is folded into one edit, so redlines read as phrases rather than confetti.
- No space is rendered before `. , ; : ! ? ) ] " '`.

## 5. Output
- `compareTexts(old, new)` returns `{ changes, stats }`.
- Each change has a `kind` (`equal` / `inserted` / `deleted` / `modified` / `moved`), the old and new clause, word ops, inserted / deleted word counts, `risks` and a label.
- `stats` counts changes, insertions, deletions, moves, inserted / deleted words and high-risk changes, plus the share of unchanged words.
- `filterChanges(changes, 'all' | 'risk' | 'additions' | 'deletions')` drives the jump-to-change sidebar.
