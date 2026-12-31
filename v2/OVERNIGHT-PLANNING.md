# SRC 209 · Deploy and Roster

## Local review on 1 January 2027

All checks use disposable school fixtures. The reviewer made no changes to a school plan, membership, lesson, calendar event or delivery setting. See the [task register](TASKS.md) and [earlier acceptance checks](RECOVERY-UAT.md).

| Area | Reproduced problem | Acceptance result |
| --- | --- | --- |
| Deploy IP | A reader saw an automatic marker with the switch off. With it on, the same view omitted the inherited teacher. | The table now displays the inherited teacher once with (FT), manual overrides, exclusions and group coverage. A disabled switch stops inheritance. |
| Roster import and reuse | Different published plans shared a draft revision. The server accepted a preview of one and saved staff from the other. | Both operations now check the exact publication. An older review fails with 409 before storing new days. Review again to use the updated names. Earlier saved days and templates remain intact. |
| Roster import | Changing one clash cleared manual teacher links. | The same file retains its links while the lesson preview and confirmation reset. A fresh upload starts a new review. |
| Roster validity | Verify range limits, week changes and closed dates. | A Friday start, New Year, leap day, a skipped first week, a full 60 weekday term and the two week reuse cap passed. An absent publication leaves no Save action. |

## Operational checks

1. In a disposable plan, compare IP as a listed reader and an editor. Check inherited teachers, manual exceptions, level warnings and teaching group scope.
2. Use a synthetic two week timetable. Map a renamed teacher, choose a different clashing lesson and confirm that the linked teacher stays selected. Review and confirm the changed lessons before saving.
3. Start a review, publish another disposable plan with matching revision and shared staff, then try the old review. Verify that no day was added and a fresh review shows the current names.
4. Open an older saved timetable. Reuse one day with the current publication and verify that the original day still has its original names.

Only a school approved rehearsal can verify the real source timetable, named teacher identities and closure choices. No school records belong in this file.

After a delegated PAL save the reader now refreshes the switch and revision from the returned plan. Ten PAL and User browser checks passed on the updated view. Earlier focused checks covered 370 service cases, 29 Deploy browser cases and 19 import cases. The groups overlap.
