# Browser PDF / DOCX contract redline diff specs (CC0)

Small, dependency-free TypeScript reference modules and specs from [DiffDrop](https://diffdrop.crispsuite.com), CrispSuite's browser-local contract compare tool. DiffDrop reads two versions of a PDF or DOCX in your browser, shows a word- and clause-level redline and flags high-risk changes. These modules are published under **CC0 1.0**, so anyone can read, reuse or improve them. They make no network calls and don't touch the DOM.

**Try it live:** https://diffdrop.crispsuite.com. Click "MSA v1 vs v2" or "Lease / NDA" to run the real engine on fictional contracts in your browser. Nothing is uploaded.

> DiffDrop and this code compare text automatically. The output is **not legal advice** and may miss or misread changes, especially in scanned PDFs, tables or heavily formatted documents. Always read the full documents and get professional advice before signing.

## Specs

| Spec | Covers |
| --- | --- |
| [`specs/clause-redline.md`](specs/clause-redline.md) | Text normalisation, clause splitting, renumber-insensitive clause keys, Myers clause alignment, similarity-weighted pairing, moved-clause detection, word-level Myers diff, filters and stats |
| [`specs/risk-detector.md`](specs/risk-detector.md) | High-risk change rules: money, %, dates / deadlines / Net terms, liability, indemnity, termination, IP, governing law, confidentiality, non-compete, auto-renewal, payment, and shall / must / may obligation flips |

## Files

| File | What it does |
| --- | --- |
| `src/diff.ts` | `normalizeText`, `splitClauses`, `clauseKey`, `tokenize`, `myers`, `diffWords`, `similarity`, `alignClauses`, `compareTexts`, `filterChanges`, `sideOps` |
| `src/risk.ts` | `detectRisks`, `detectModalityFlips`, `editSummary`, `riskTags`, `RISK_LABELS` |
| `src/gating.ts` | Free-tier rules: 3 comparisons per local day, 5 pages per document, exports Pro-only; samples never counted |
| `src/samples.ts` | The two fictional sample pairs: an MSA and a commercial lease / mutual NDA. All companies, people and addresses are invented. |
| `test/` | `bun test` suites: normalisation, clause splitting and alignment, moves, word diff, risk rules and modality flips, gating, and an end-to-end run on the samples |

PDF and DOCX text extraction live in the DiffDrop app; pdf.js is bundled locally and the DOCX reader uses fflate. This repo starts from the extracted plain text, so it stays dependency-free.

## Run the tests

```sh
bun test
```

## Licence

[CC0 1.0 Universal](LICENSE). This is a public-domain dedication, so no attribution is required.

DiffDrop is not affiliated with Draftable, Litera, Adobe or any other comparison product.
