# Equipment release review

## Clearing a selection in OVERLORD · 2 January 2027

In Dashboard, choose a loan from the movement timeline or **Inspect any booking**. Returning to the empty prompt must restore **Nothing selected**. The previous loan details, action buttons and photo access disappear together. Select the booking again to review it. Changing this selection does not update a loan.

The [local booking walkthrough](tests/suite-equipment.spec.js) checks this with synthetic data before completing a partial return. No school loan or photo is needed.

31 December 2026, Singapore. Reviewed against SRC 174 in [LORD parity](LORD-PARITY.md) and [Suite](SUITE.md).

## What changed

* LORD reads the borrower's history, active reservations and unresolved custody. It keeps the same conflict checks. Cart setup enforces the booking limit of 20 device groups.
* A declared return or evening closure stays **Awaiting physical check**. STARLORD shows **Check return** and requested accessories without the incident details. OVERLORD counts verified returns after the Admin check. Public and guest labels suppress email and mobile number patterns.
* REIGN limits mixed date batch references to the archive period and counts recorded collectors. An older archive can therefore differ on comparison.
* A new relief collection can trigger a WhatsApp reminder that day even if the imported booking lacks a creation date. Older notices stay suppressed. Photo and receipt delivery require a dedicated LORD relay audience.

## Evidence

All 94 Node tests and 13 local Playwright scenarios passed. Two earlier page loads exceeded five seconds on the shared host. The repeat allowed 18 seconds per assertion. Repository timeouts are unchanged.

Checks covered signed and ad hoc collection, mobile return links, proof limits, partial returns, Admin permissions, signage and REIGN exports. Twelve simultaneous HTTP booking attempts against a local Worker and D1 produced one commit and eleven conflicts in 1.31 seconds. Replaying the successful request created no duplicate. Independent changes still require a fresh revision after a conflict.

A simulated evening sweep processed 14 eligible loans in two batches. Three late or test loans stayed open. Mock WhatsApp accepted one summary. An uncertain Telegram result stayed on record without automatic retry. The separate PR 327 gateway passed 42 simulated routing checks, including ad hoc links.

## Local performance

Two paired runs compared the release 190b baseline and this change. Each used 2,000 past loans, 64 live reservations, 80 inventory entries and synthetic receipts. Times are milliseconds on a shared Node 24 host. Values show the range across both runs.

| Operation | SQLite results before → after | p95 before | p95 after |
| --- | ---: | ---: | ---: |
| LORD borrower | 4,209 → 185 | 437 to 596 | 6 to 16 |
| STARLORD | 64 → 64 | 3 to 38 | 3 to 8 |
| Relief list | 65 → 65 | 8 to 25 | 36 to 70 |
| OVERLORD Admin | 8,337 → 8,337 | 591 to 740 | 452 to 1,058 |

The adapter counts rows returned by SQLite. D1 billing and network latency were outside this test. Each run used 25 reads per view and 10 for Admin. LORD kept its 40,879 byte response. A burst of 16 attempts for one cart fell from 69,439 to 2,676 rows. The baseline took 3.03 and 3.39 seconds. The patch took 0.30 and 0.40 seconds.

The relief list looked slower in the short samples. Alternating 100 reads per version gave medians of 4.56 and 4.55 ms and p95 of 42 and 29 ms. Recheck latency and the 3.19 MB full Admin ledger used by REIGN on representative infrastructure.

## Before release

The mobile number is self declared. No SMS verification occurs. This review used synthetic data and mocked providers. It changed no production flags, routes or tenant records. Confirm relay configuration and provider delivery separately. The new indexes are additive. To roll back, restore the prior Worker and assets. Keep all booking and delivery records.

Run in a prepared local V2 checkout with outbound delivery disabled.

```sh
node scripts/equipment-benchmark.mjs
node --test --test-concurrency=1 server/lord-*.test.mjs tests/lord-*.test.mjs tests/suite-reign.test.mjs
node_modules/.bin/playwright test tests/lord-*.spec.js tests/starlord.spec.js tests/suite-equipment.spec.js
```
