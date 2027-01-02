# Preserve operational room identity through publication

Model: Codex. Claimed 3 January 2027 at 02:19 Singapore on codex/v2-deploy-venue-bindings-524.

After PR 524. Check active Roster and applied STAPLER rooms against the current edition and next physical room IDs. Carry renamed labels across editions and reject unresolved transfers. Synthetic only. No live changes, deployment or cutover.

A publication now carries active room label bindings by physical ID from the dated Roster timetable into the next edition. Both Publish and Republish reject moving an occupied label or retiring the room while a lesson still needs it. The planner sees the date and label. Completed days, elapsed lessons and suspended lessons do not prevent a change. The binding index stays internal, with no teacher or lesson details.

All six initial baseline and applied STAPLER reproductions failed before the fix. The first correction lost the existing fallback for a timetable imported after a rename. Restored that compatibility and verified the original case. All 397 local service checks and four local browser cases passed, including 12 room checks, 11 further editions after a rename, exact Singapore bell boundaries, dropped replies and the manual. Synthetic only.

Hold for booking impact review, cancellation receipts, Contacts comparison and hosted UAT. Reverting the code makes new binding records unread, so avoid publication during rollback. No school writes, deployment or cutover.
