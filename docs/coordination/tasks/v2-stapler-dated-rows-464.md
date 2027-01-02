# Review dated timetable rows and preserve planning instructions

Model: Codex. Claimed 2 January 2027 at 18:34 Singapore on codex/v2-stapler-dated-rows-464.

After PR 464. Owner request relayed 2 January 2027 at 18:27 Singapore. Add exact teacher, class, venue, group and period review for separate dated worksheet transcriptions with clear exceptions, classless duties and revision notes. Use synthetic fixtures only. Keep original baselines, Classic editing, access checks, local draft, independent save and official Roster. No Apply or publication.

## Evidence at 18:43 Singapore on 2 January 2027

SRC 291 and 292. The owner specified Classic first. The [original model](../../../roster-update/public/roster-stapler-model.js#L448) accepts an Offline plan, unlike generic worksheet cells. Its importer reconstructs represented teachers’ days from the original, clears mats and may park generated breaks. The original tile dialog has subject, venue, class and group fields. No dedicated duty instruction. [Four synthetic dates](../../../v2/tests/stapler-classic-dated.test.mjs) verified this contract. No code or production changes to Classic.

The [V2 controls](../../../v2/public/stapler-worksheet.js) read explicitly dated JSON prepared from a worksheet, not arbitrary Excel layouts. Exact source labels or reviewed matches only. Replacing selected teaching days includes blank periods. V2 retains other current teachers, mats and Pit. It rejects break conflicts for explicit review. The [review rules](../../../v2/public/stapler-dated-rows.js) distinguish partial periods and full replacement. The [guide](../../../v2/ROSTER-WORKFLOWS.md#dated-changes-from-a-worksheet) describes the controls, cautions and example. Preserve the source privately with any lesson recovery file.

The plan version stores directions alongside the lesson array. Display in Plan management and the original workspace. Mark changed duties and retain the source reference. Validate the teacher, subject, class, group, venue and periods before accepting instructions. Verify the server preview and saved version. Working day, publication and delivery remain separate. Never reuse worksheet directions as absence or relief notices.

Local checks passed 416 service and related tests, including independent publication isolation and the original model on all four dates. The focused Chromium case passed through import, changed matching, consent reset, local history, checked preview, save, read back, starting comparison and planning notes. The school scale 100 teacher and 40 class movement also passed before adding the note viewer. GitHub and deployment evidence follow separately. No actual school files in the repository or these tests.

Rollback the V2 application and Worker together, keeping the stored plan chunks and version history. Prior readers cannot show planning notes. Restore this reader before editing those revisions. No new bindings, schema migration, messages or authority changes.
