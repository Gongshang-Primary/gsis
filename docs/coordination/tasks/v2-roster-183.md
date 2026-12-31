# V2 Roster and LORD relief entry

Model: Codex. 31 December 2026 Singapore. Branch codex/v2-roster-183 from edaa8d59134590f6711a6e32c148091153df0650 (PR 329). Review by separate Codex agent. Owner requests SRC 183 and 184.

Scope is V2 Roster UI, scheduling, allocation, concurrent writes, LORD landing and sign in links. Preserve current school routing, Google authority, versions, credentials, Roster records and notification switches. Use synthetic concurrent sessions, verify privacy and retries, inspect remote browser behaviour, compare legacy UI with V1 specifications and later V2 instructions. No production Roster cutover or live test messages.

## Draft review

[Pull request 330](https://github.com/Gongshang-Primary/gsis/pull/330) contains [the page and workflow comparison](../../../v2/ROSTER-UI.md). Check the exact revision and its Actions run on the pull request. Coder, reviewer, tester and specification checkpoints use the existing school documents.

The signed in LORD view and guest entry share a large labelled link to the existing collection and return flow. Roster follows the old navigation with shorter labels, the published Deploy roster, aSc import, named draft decisions, employer limits, peer protections, historical allocation evidence and visible releases. V1 accelerated specification sections 7 through 9 inform the allocator. The later school decisions on layers and R order take precedence. No scheduler action publishes or starts a provider send.

Local tests use synthetic SQLite, fixtures and a loader in place of unavailable packages. Check the GitHub build, service and Chromium steps separately for the actual bundled app. Earlier failures included a stale annual ranking expectation and a missing startup import. The branch corrects both. Guard concurrent reports by request ID and reviewed row, rerun same duty and independent duty conflicts and check the two tab subscription in the Worker.

No routing changes, migration, secret updates or provider traffic. Before switching, rehearse recovery, reconcile legacy data and verify effective school dates and peak on the target service. Follow the indexed report rollback in ROSTER-UI.md before reverting to the prior Worker. Retain all receipts, publication snapshots, allocation history and acknowledgements. Freeze and reconcile differences before changing writers.

## Follow up after remote checks

The full GitHub workflow passed at [991a9297](https://github.com/Gongshang-Primary/gsis/actions/runs/52877088211). The old live absence form and configuration loaded on retry. The next review adds closure skips, daily ad hoc and SRE tests, first report LSE notices, and a review of unsent assignments and cancellations. Test a hidden intermediate version, a changed number with the same suffix, acknowledgement while queued, and an unchanged cancellation at republication. Store the visible predecessor and per teacher continuity with each release. Preserve those records and reconcile outstanding notices before reverting the queue reader. No change to production routing or dispatch switches. See PR 330 for the exact checks on the new revision.
