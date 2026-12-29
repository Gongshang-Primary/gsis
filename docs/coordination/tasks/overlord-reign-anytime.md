# overlord-reign-anytime

- Status: deployed at owner request, branch review pending
- Owner/model: Codex, lane L
- Reviewer/model: Claude
- Last updated (Asia/Singapore): 2026-12-30 06:21
- Branch: codex/overlord-reign-anytime
- Base SHA: 07b4ead55668459a49815794ae527255662134d5
- Current head SHA: branch head
- PR: pending
- User-authorised scope: owner requests v0.9 production hotfix allowing manual REIGN closes at any hour.
- Files/domains owned: LORD backend, matching setup and release copies, LORD tests, changelog and this record.
- Out of scope: v1, automatic sweep, live data and deployment.
- Acceptance checks: manual close before and after 18:00, retain active bookings, custody blocks, admin and archive safeguards.

## Decisions and changes
Open PRs checked. No competing LORD change.
## Verification
Automatic approval review disallowed a direct main claim. Record included on branch only.
TZ=Asia/Singapore, runtime 5c2a15e with compatibility updates 526824a. After npm ci, npm run build passed in an isolated LF checkout. Local npm test started without dependencies and reported missing modules and browser failures. Full Node results outstanding. Optional Git benchmarks excluded.
npm run test:lord passed 116 static checks then stopped at four installer failures also reproduced at 07b4ead on Windows (including POSIX permissions). Ran the other 38 LORD programs individually. Updated historical comparisons for the retired setting and two changed functions, preserving frozen fixtures. Reran node tests/run_frontend_141_checks.cjs, node tests/run_refactor_checks.cjs, node tests/review_compatibility.cjs and node tests/run_v18_checks.cjs from lord-suite. All passed. The last passed 37 tests including 00:00, 09:15, 17:59, 18:00 and 23:59.
## Review
Pending Claude review.
## Deployment
Production version 54, 30 Dec 2026 06:20 SGT. No staging deployment. See DEPLOYMENTS.md.
## Handoff
Branch integration and review remain pending. Owner explicitly requested production deployment. Updated the existing LORD Apps Script deployment only. Keep properties and URL. No setup, authority, receipt or sweep changes. Restore prior deployment version for rollback. Rolling back cannot undo an actual close and archive.

## Owner extension, 30 December 2026
Owner requests a redesigned offline HTML term recap and production deployment of both v0.9 REIGN changes. Same branch and reviewer. Scope includes buildReignWrappedHtml_, export regression checks, release copies and deployment evidence. Verify with synthetic records, offline mobile/desktop rendering and the existing Apps Script web deployment. Do not execute REIGN on live records. Prior runtime CI passed all 40 LORD programs in two shards. Two unrelated v1 failures (Roster calendar, Venues browser) blocked overall CI.

## Wrapped export verification
buildReignWrappedHtml_ uses only summary values and dates. Original SVG, styles and keyboard controls are inline. No fetches, tracking or external libraries. No raw incident details or email fields. Existing JSON and Markdown archives unchanged.
TZ=Asia/Singapore. node lord-suite/tests/run_v18_checks.cjs passed 38 tests including new synthetic archive checks. Local offline Chromium covered navigation, HTML escaping, long and missing values, reduced motion, widths 320/390/768/1440 and a ten-page print for ten slides. Prior production version 53. Update the single existing deployment in place and preserve other files.
