# Reconcile teacher periods and instructions during worksheet review

Model: Codex. Claimed 2 January 2027 at 19:59 Singapore on codex/v2-stapler-review-periods-476.

After PR 476, SRC 290 and 294. A compact classless duty row may cover multiple teachers and periods. Show the period totals, shared appearances, and instruction coverage through review and reopening. Measure review layout with the full notes intact. No new storage, changes to the source or school writes.

## Evidence

One worksheet line can represent several teacher periods. The review now explains the difference between Teacher POV and Class POV and counts private day notes separately from matching instructions and their teacher periods. Corrected duties still open for review. Regular notes open on demand with full text search.

A synthetic 426 row file with 540 teacher periods, 270 private items and 652 class appearances was reviewed 17 times in Chromium. The initial scroll height fell from 37,039 to 2,069 pixels and median review through layout from 188.5 to 115 ms. Opening all six details and all notes together shifted work to expansion. Combined median time rose from 358.6 to 495.7 ms in that sample. Retain the compact overview for navigation. No claim of a faster full expansion. Both retained 1,353 entries in six details and all 270 private items.

422 local service and model checks, five manual checks and seven browser cases passed. The four date synthetic search check originally looked for digits that also occurred in each date. Unique references distinguish individual notes from dates. All four rehearsals passed, including save, reopen, both grids and original cards. No production or school changes. Revert the V2 display changes if needed.
