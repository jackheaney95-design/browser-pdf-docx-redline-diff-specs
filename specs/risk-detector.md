# High-risk change detector

Implemented in [`src/risk.ts`](../src/risk.ts). It runs on every non-equal clause change and returns `RiskFlag { category, label, detail }`. A change with at least one flag counts as **high-risk**.

## Values (compared old vs new)
| Category | Matches |
| --- | --- |
| Money | `$`, `A$`, `AU$`, `US$`, `NZ$`, `AUD`, `USD`, `NZD`, `€`, `£` amounts, `k` / `m` / `million` suffixes, `… dollars`. Trailing punctuation is never captured. |
| Percentage | `5%`, `5 per cent`, `5 percent` |
| Date / deadline | calendar dates, `30 days`, `12 months`, `2 years`, `business days`, `Net 14` |
| Number | other numbers whose value changed, checked only when no other value rule fired, ignoring clause numbers |

A value flag fires when a value appears on only one side, for example `$500,000 → $50,000` or `Net 14 → Net 60`.

## Terms (in any changed clause)
A term flag fires when the inserted or deleted words mention the term, or when the changed clause itself is about it. Terms: liability, indemnity, termination, intellectual property, governing law / jurisdiction, confidentiality, non-compete / non-solicit / restraint, auto-renewal and payment terms.

Generic words (`fee`, `rate`, `charge`, `price`) are flagged only when they are themselves edited (`changeOnly`), so a clause that merely mentions fees is not flagged.

## Obligation flips (modified or moved clauses only)
- Modal and qualifier phrases are pulled from the deleted and inserted words: `shall (not)`, `will (not)` / `won't`, `must (not)`, `may (not)`, `cannot`, `is / are / does / do (not)`, `should`, `is required to`, `sole discretion`, `include / exclude`, `unless`, `except`, `and / or`, `before / after`, `at least / at most`, `minimum / maximum`, `exclusive / non-exclusive` and others.
- A swap between a symmetric pair is flagged as an obligation flip, for example `shall → shall not`, `may → must`, `should → shall`, `including → excluding`, `and → or`, `before → after`, `at least → at most`, `non-exclusive → exclusive`. An obligation such as `shall not` becoming `may` is also flagged.
- Negation fallback: a `not` added after or removed from an auxiliary verb (`shall`, `will`, `must`, `may`, `is`, `are`, `does`, `do`, `need`, `can`, `would`, `should`) is flagged as "negation added / removed".

## Details shown to the user
- Inserted or deleted clause: `clause added: "…"` / `clause removed: "…"`, truncated.
- Edited clause: `<term>: <old> → <new>`, built from the word ops.

This is a heuristic triage aid, **not legal advice**. It can miss changes and can flag harmless ones.
