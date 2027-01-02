# Show applied timetables independently from relief release

Model: Codex. Claimed 2 January 2027 at 20:09 Singapore on codex/v2-stapler-apply-visibility-478.

SRC 296 and 298. After PR 478. On a successful Apply, make the dated timetable visible immediately to authorised Roster readers. Keep saved and confirmed drafts private and release relief only through Daily Notify. Cover staff projections, individual timetable, workflow stage guidance, tests and guide. No real Apply, publication or notifications.

## Scope

SRC 296 and 298 after #480. Apply creates an immutable, dated lesson grid and verified personal links in the existing transaction. Save and Confirm keep drafts private. Roster users can read the applied version and frozen comparison immediately. Absences and relief require a separate visible publication. Withholding those duties leaves the applied grid intact. Historical dates without snapshots keep their verified release behaviour. Never reconstruct an applied grid from later working data.

## Verification

170 focused service checks, five publication checks including rollback and removal of a final lesson, five manual checks, nine Chromium planner and personal scenarios, then five personal scenarios including a real applied fixture without relief and two availability scenarios passed. The first final lesson fixture incorrectly removed every lesson in the school. The corrected fixture retains a second teacher and tests the intended case. Reviewed timing, identity changes, hidden relief, reapplication, private notes, recovery, and source comparison. Broader regression running separately. No production change or school write.

## Handoff

Review this exact commit. The additive snapshot tables must stay in recovery. Revert the code to return to publication only views, preserving all dated records. Check venue impact before any school Apply. A release and any operational use are separate decisions.

### CI follow up

Reproduced all five browser failures on 2ca7ca82. The phone now offers plan stages on tap with the applied status in view. Retained the Classic row caption when the relief release is also visible and display the applied version immediately below the grid. Exercise clock differences before Apply and frozen times after Apply in separate browser tests. All six targeted Chromium checks pass with the original phone height limit and exact Classic cell comparisons.
