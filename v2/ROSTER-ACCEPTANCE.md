# Roster release acceptance

## Common meeting and lunch periods · SRC 311 to 313

1. Use the same date and three teachers as a teacher, administrator and duty officer. Check identical rows and CSV with blank R and no saved hours. A common gap needs confirmation. Old regular Staff periods cannot establish attendance or rule out a meeting.
2. Report one absence, reserve a second teacher for a colleague and draft cover for a third. Only the actual absence changes the meeting result. Compare the page and CSV before and after withdrawing the request. Release cover through Daily Notify. Check only the released teacher becomes busy. Change the draft and check again. Withhold the release and confirm the duty disappears. Release the changed duty. Check all roles see the same result without private details. Check expired results, date changes, different school bells and a reported full day absence.
3. Open a date applied before independent snapshots. Only the visible suspended publication can supply its lessons. Apply a separate date and repeat. Remove a modern grid and its links in a disposable backup. Verify readers and recovery reject the missing grid.
4. On duty, choose **Check relief eligibility** for allocation checks. Test procedures below that start in relief mode refer to this explicit choice.

## Applied timetable and relief release · SRC 296 and 298

1. Save a private plan as version 1. Confirm as version 2. Verify the working day and normal teacher timetable stay unchanged. A sponsored planner cannot apply.
2. As an authorised duty officer, read the date, version and venue impact before applying. Without a relief release, ordinary users must see the active lessons, breaks and dated original. Check that private instructions, parked lessons, identities, unpublished relief and absences stay private.
3. Restore to version 3 and confirm as version 4. Readers must still see version 2. Apply version 4 and check that it replaces version 2. Verify the original clock and aliases independently of later edits. Block a changed account from personal history.
4. Release relief in Daily Notify, then withhold it. Verify only released relief and absence details disappear. Rehearse both a historical backup and one with applied snapshots.

## STAPLER row and card order · SRC 300 and 301

1. Use nonalphabetical aSc teachers, reverse the working list, and check the saved source order in both preview and Plan management. Append a guest. Verify aliases and lessons survive a save and reopen.
2. Compare Class POV against Deploy Info. Verify P1 forms in the saved order, TG2 before TG10, then P2. Check a group across levels, a group without a form and a card shared across forms. No extra class, assignment, period or recess may be written.
3. At 390 and 1440 pixels check teacher and class cells with several active cards, several original cards and only one kind of card. Active cards must finish above the first grey comparison. Repeat after a move, filtering, comparison toggle and refresh. Preview must take no lock.

4. Start blank. Import a Classic 4.3 file with reversed staff, new forms and a group shared across levels. Check both grids before saving and again after reopening. An unused published group must stay absent. On an older independent plan, add a verified aSc source for the date. Check display order without changing source links, weekly calculations, plan version, lessons or staff.

## Missing relief inputs · 2 January 2027 SGT

1. Import a synthetic baseline with no overrides and blank weekly R. Verify **Policy default** for linked regular teachers and **Check eligibility** for unknown links. Check relief eligibility must distinguish unverified weekly R from zero. Confirm no automatic duty for either case.
2. In Find meeting time select two teachers and verify a reported absence rules out a common period. On expiry, discard working eligibility and hide the input summary.
3. Use Review staff periods and Review relief calculations without applying changes. Verify the selected date stays fixed. Public timetable readers must not see working inputs. Own arrangements use separate rules and Contacts links.

## Find a suspension date · 2 January 2027 SGT

1. On a phone, pick a date near the end of a long list. Use Show selected date. Both the date and Preview STAPLER must come into view without any planner read, edit or lock request.
2. Check a saved revision newer than both the confirmed and the applied revision. All three values must be legible. A date in use still allows preview. Past dates should show View only for editing.

## Date on the original grids · 2 January 2027 SGT

Open [Preview upload](tests/roster-stapler.spec.js) on phone and desktop. Verify the weekday, day, written month and year in the heading even when the browser shows the month first. Refresh. In a saved synthetic plan type a partial year. The displayed date, grids and editing rights should remain on the open plan. Blur the field, then enter a valid different date and check navigation once.

## Check availability and Find meeting time · 2 January 2027 SGT

1. On the [availability screen](tests/roster-availability.spec.js), check the source and school date. Show Applied STAPLER only for the applied date. Change teachers. Compare the shared relief total with each Yes in the table. Exclusions count the whole team and can overlap.
2. Give both test teachers no remaining R. Verify zero eligible periods together, then switch to Find meeting time. A gap does not prove relief eligibility. Compare an applied day with the original dated baseline. Check that a normal day offers no suspension comparison.
3. Refresh an expired view. Remove a selection and check the totals again. A published view must never expose the working day or certify a teacher for relief.

## General notes for several teachers · 2 January 2027 SGT

1. Report two teachers in a synthetic school. Open only the first teacher and enter a common note. Change the second teacher's Contacts address to another teacher before submitting. Check that neither report is saved. If the second teacher is opened before submission, the common note must clear with a warning.
2. Repeat with an unrelated Contacts edit. Both reports should retain the note. Lesson instructions stay with the intended teacher. No relief instructions must omit both general and personal notes.
3. Check the same selection across dates with no relief lessons. Review the selected teachers and dates again after a school service restart. A retry of a recorded submission must reuse the original receipt.

## Parked breaks and unequal periods · 2 January 2027 SGT

1. In the [original planner](tests/roster-stapler.spec.js) use two adjacent 15 minute periods as the recess default. Park the break. Move it to one 30 minute period containing a lesson. Check the Card Pit for the displaced lesson. Save and verify that the working day still has its lesson.
2. In the [V2 controls](tests/stapler-recess-moves.spec.js) place the break at the last bell by click, keyboard, drag and dialog. Check the teacher, room and destination times in the review. Undo and redo. Reset the break. Leave the displaced lesson parked for review.
3. Move back from one period to two. Reject any gap, partial period or change of duration. A placed break must still advance one compatible slot at a time when moving lessons.
4. In a synthetic school check both offline day copies, the planner JSON and the closed backup rehearsal. Verify that only Apply changes supervision. Use the [recovery procedure](ROSTER-RECOVERY.md) before any rollback.

## Identity in a Classic matrix · 2 January 2027 SGT

1. Generate an original [two day matrix](tests/classic-history-fixture.mjs) with one named teacher. Give each day to a different teacher with the same name in V2. Expect Check identities on both days. Preserve the daily totals. Repeat with a different current name and the same published name.
2. Use a single teacher ID for both days. Expect Same counts. A matrix cannot prove individual assignments.
3. Reject a Classic opening proposal across a January boundary, with a missing day or a fractional amount. Inspect a valid local proposal and its final review for the archive warning. Cancel without saving.

## Review recess changes · 2 January 2027 SGT

1. In [Recess Regression](tests/roster-recess.spec.js), extend a plan from a day with a moved STAPLER break across a closure into a baseline day. The final review must show each date, the source of the break and all added duties.
2. Switch from a moved P8 break to fixed P6. Check the removed and added duties together. A second plan covering the same class and period must not appear as an extra duty. Cancelling preserves the draft.
3. Check that removing a duty with an assigned supervisor or No relief still blocks the save. Earlier publications stay unchanged.

## Teaching group names across dates · 2 January 2027 SGT

1. In [Custom Notifications](tests/roster-notices.spec.js), preview Blue in 4A and 5B on one day, BLUE in 6C on another day and a standalone Blue group. A shared row also includes 4C in Red. The scope must exclude 4C. The counts cover only the selected date.
2. Limit to 6C. Verify the current date shows no recipients. Test all matching classes separately. Changing the filters must clear that confirmation.
3. Pause, reactivate and remove the test rule. Only the instructions may change. Keep published directions, delivery records and earlier exact label rules intact.

## Learn about auto allocation · 2 January 2027 SGT

1. In a synthetic account, open How relief works. Retry a failed My calculations request without leaving the rules page. Change week during a delayed request and check that the previous result cannot replace the current one.
2. Use 84 weekly periods, a timetable window of 70 and a workload of 24. The weekly quota is 50 R. Check the fraction before rounding down. Formula and terms must explain the average and show the full precision note.
3. Review current and saved rules separately. Check group order, daily limits, consecutive blocks and preference directions. Test copying and manual selection without names, personal calculations or publication IDs.
4. Assign automatically and have the duty officer override with a reason. Rerun before release. Verify the staff view before and after release, then return to automatic choice. Distinguish the officer from the publisher. Check missing or ambiguous contact names and earlier records without decision history.

## Original STAPLER divider and rapid scrolling · 2 January 2027 SGT

Move the divider right then left. Scroll the class grid in the same browser frame. Check that both panes follow the class position. Repeat in the teacher grid. Then move a card between panes, hide and restore each view, and check that the columns stay aligned. See the [regression tests](tests/stapler-workload.spec.js).

## Original STAPLER on small screens and restored lessons · 2 January 2027 SGT

1. Delay the editor download in an isolated preview. Cancel loading by keyboard and by button. Reopen before the first download finishes. Verify that the preview acquired no editing lock and created no plan.
2. At 320 by 568, 390 by 844 and 844 by 390, jump to Teachers, Classes and Pit. Each pane must receive focus below the navigation. Hide a view, check that its shortcut is disabled, restore it, then use Controls. At 1366 by 768 keep the normal desktop heading.
3. In a synthetic draft, select Math, go to the Pit, park it and move it into a class period. Check both grids and undo twice. The saved revision must stay unchanged.
4. Restore a covered lesson with the original teacher, period and details plus one genuinely different lesson. Before applying, count one timetable change and one link change. Keep ambiguous copies, changed staff and changed details in the timetable count. No card IDs may be rewritten by the comparison.

## Dated weeks and historical reports · 2 January 2027 SGT

1. In a synthetic school, apply a Monday STAPLER plan that has no linked weekly import. Keep the two comparison rows. Check the five dated rows in Calendar week, including a published Thursday. A teacher must see Unavailable on withheld dates. An authorised administrator may inspect the working week. A missing source must never produce a guessed Odd or Even export.
2. With a linked pattern, inspect Teacher, Class and TG, then export both weeks. Check P16, the parity override, all five weekdays, skipped dates and publication limits in the workbook. A dated export must still use the selected day.
3. Give separate teachers matching names, rename one, and include a third matching name earlier that year. Compare By teacher, Teacher by date, Annual R, Activity details and Excel. The record number within a report must follow the same teacher. Check as a duty officer with fewer authorised dates. Record numbers cannot be used to match people across separate reports.
4. Leave two teachers with missing period evidence on the same day. Include both known and unknown periods for one person. Count one incomplete day per teacher, two affected teachers that date and two teacher days in running totals. Keep known period counts, zero and unavailable distinct.

The rehearsal compared synthetic data against the Classic renderer and workbooks. It provides no evidence for the actual 2026 school totals. Keep the official archive comparison open.

## Report Absence draft recovery · 2 January 2027 SGT

Use synthetic records only. Select two teachers on two dates with shared periods P2 and P3. Give one teacher a dated note, grouped text and a free colleague for P2. Leave the second teacher blank. Temporarily narrow and restore the dates. Revisit each teacher. Check that only matching lessons and dated notes return. A common note must clear on a new selection.

1. Change the colleague account, interchange the absent teachers or change which class each teacher covers while keeping the same display labels. A stale first submission must leave zero new reports. Try both storage formats.
2. Start a new school object with the same data. Check Earlier instructions excluded under the same teacher and date. Editable lesson text and choices must be empty. A replacement teacher must see none of the earlier text. Verify discard, cancellation and deliberate omission.
3. Drop the reply after a successful submission. Retry the same report. Check a single receipt and exactly one record per teacher and date. No colleague request should be sent.
4. For Own arrangements, check a blank, zero and positive R against both empty and explicit availability. Confirm that a timetabled free period by itself is insufficient for a proposal. Keep school availability and R unchanged.

## Signed in review and recovery · 2 January 2027 SGT

Dot 381A and 417A reopened V2 after the earlier sign in failure. The screen identified V2. Cloudflare independently reported version 180 from [PR 417](https://github.com/Gongshang-Primary/gsis/pull/417). Read the partial results below as hosted observations at 1363 by 936. They do not verify the later repairs.

1. The 4 January Odd week upload preview showed 96 teachers, 41 class rows and 400 lessons. Both panes aligned across P0 to P16. Clearing filters restored the rows. No saved plan was available. Verify a changed lesson and its grey original on a synthetic copy.
2. Selecting 4 January kept Saturday 2 January in My Relief Duties. Both rows were blank and aligned, with no active teaching link. A populated personalised comparison still needs an authorised session with published work.
3. Report Absence showed two selected teachers, adjacent and separate lesson fields, blank instructions and a matching availability header. Discard cleared the form. No eligible colleague appeared. The catalogue showed one upload and 48 dated days. Teacher and class Odd and Even tables had seven rows and 18 columns at P16. No import, activation or report was submitted.
4. In the [planner tests](tests/stapler-workload.spec.js) delay a renewal through expiry. Return to Plan management, reacquire the date and recover the Card Pit. Deliver the old success and error separately. Neither may replace the new lock. Revoke an old grant after a planner joins the duty team and separately while they still rely on the grant.
5. Hide each pane in turn. Scroll horizontally, restore it and check P9 against P9. Move the divider to both limits. Verify the first recess title below the class heading. Filter away the selected card and clear the selection. Move a complete level beside an incomplete one and restore the downloaded plan. Check a displaced lesson in both panes with comparison on and off.

## Protecting unsaved rules · 2 January 2027 SGT

1. In [Manage Absence Type](tests/roster-ui.spec.js), move a type by button and by drag. Undo the order, period and availability changes. Only an actual change should warn before leaving.
2. In [Recess Regression](tests/roster-recess.spec.js), change a period, then cancel Edit, Clear and Deactivate. The draft and existing plans must remain intact. Save name must preserve the unfinished plan without saving it. A plan change must never rename the group.
3. In both pages, try a different date, return Home and close the tab. Cancel each prompt and check the draft. Simulate a failed save and retry. After success, change date without another prompt. Use local fixtures only.

## Reading incomplete allocation evidence · 2 January 2027 SGT

1. Use [My Relief Duties](tests/roster-personal-day.spec.js) on a released test day. Compare the upper row against the dated duty table. Both must show the same P3 lesson. Read the ordinary timetable below it. Do not treat a blank weekend as a working date.
2. In the [allocation test](tests/roster-allocation-log.test.mjs) remove or shorten the saved reasons. Confirm both lessons still display and no reason shifts. Release only P2. Check that P4 remains and the original stored evidence has not changed.
3. Supply a duplicate or incomplete assigning officer in a [personal record](tests/roster-personal-day.test.mjs). The lesson must remain visible without attributing an officer. A verified name must still come from the original issue.
4. [Rehearse](tests/roster-recovery.test.mjs) older records with no reasons, then malformed lists and names for unknown lessons. Preserve the older data and reject malformed evidence. Never perform these changes on school records.

Use [the nested v0.9.9y paths](ROSTER-WORKFLOWS.md) for each numbered row. Each row inherits every control and exception in that path. Dot sampled legacy pages on 1 January 2027. The earlier hosted V2 session expired before these candidates were released. A sampled screen proves access only.

| Legacy function | Candidate scope and required checks | Legacy browser | Hosted candidate | End to end |
|---|---|---|---|---|
| 1. **Report Absence** | Chips, relief choice, reasons, P0 to P16, grouped notes and availability grid in 376. Check repeated review, change teacher, replace and remove cover, close versus Keep, stale choice rejection and exactly one receipt. | Sampled | Partial · Two teachers, notes and 17 periods. No eligible colleague | Pending |
| 2. **Manage reported absences** | Own records and matching selection. Verify edit and cancellation after confirmation, instruction edits and export scope. | Pending | Pending | Pending |
| 3. **Assign Relief** | Manual assign, clear, combine and no relief. Check automatic return, rerun protection, dated officer attribution and published difference. | Sampled | Pending | Pending |
| 4. **Daily Notify** | Quiet, changed and all recipients. Compare preview counts, quiet visibility, delivery failures and acknowledgement without sending live messages. | Sampled | Pending | Pending |
| 5. **Absences by Date** | School scope and review. Verify both legacy tabs, date filter, assigned relief detail and restricted access. | Sampled | Pending | Pending |
| 6. **Manage Ad-hoc relief** | Dated availability. Check new versus existing contact, partial day removal, expiry and private duties link. | Sampled | Pending | Pending |
| 7. **Stapler** | 372 to 376 add dates, past view, sponsor and revision controls. Check grant and rejection for one date, abandoned locks, rename and recovery. 381 adds custom staff, periods, cards, mats, Pit and file exchange. Verify native recovery and Classic 4.3 separately. Classic export supports continuous whole class and teacher mats in 387. Check unsupported ranges and group mats separately. | Pending | Partial · Upload, panes, filters and Pit count. No saved plan | Pending |
| 8. **WhatsApp Inbox** | Check paging, media retry, stale threads, templates, receipt state and access loss. Evaluate 371 separately. | Sampled | Pending | Pending |
| 9. **Check Availability** | Compare two teachers across absent free periods, suspended lessons and refreshed dates. | Sampled | Pending | Pending |
| 10. **Timetable** | 378 provides both weeks and a dated STAPLER comparison. Verify a manual parity override. 381 separates Class and TG lookups for explicit combined labels. Check weekly export separately. | Sampled | Partial · Both full weeks, teacher and class. P12 and P16 | Pending |
| 11. **Daily Updates** | Compare visible assignments before and after replacement. Check hidden snapshots and teacher acknowledgement. | Sampled | Pending | Pending |
| 12. **Statistics** | Compare filtered and unfiltered totals, detail and export. Historical cumulative reporting remains open. | Pending | Pending | Pending |
| 13. **Baseline Timetable** | Catalogue, radio clash resolution, optional preview and restore. Check holiday defaults, activation, skip, duplicate save and venue conflict warning. | Pending | Partial · Catalogue only. No changes | Pending |
| 14. **My Relief Duties** | Recipient Accept and Decline exist. Exercise request after SMC confirmation, withdrawal, obsolete request, actual duty after publication and instruction privacy. | Pending | Partial · Aligned empty Saturday. No linked timetable | Pending |
| 15. **Learn about Auto Allocation** | 374 adds attribution and a copyable explanation. Compare automatic, manual overwrite and peer choices against the recorded actor, date and rules. | Pending | Pending | Pending |
| 16. **Recess Regression** | Check recess exceptions on two dates, draft impact, reset and cancel. | Pending | Pending | Pending |
| 17. **SMC Duty Roster** | Check dated team changes, home display and denial on the following date. | Pending | Pending | Pending |
| 18. **Custom Notifications** | Check name settings, edit, removal, audience review and cancellation without dispatch. | Pending | Pending | Pending |
| 19. **Manage Absence Type** | Check add, reorder, disable and effect on selectable periods in Report Absence. | Pending | Pending | Pending |
| 20. **System Config** | Check allocation order, exclusions, workload limits, period settings, restore, discard, backup and report recipients. | Pending | Pending | Pending |
| 21. **Opening balances** | Compare pasted matches, unmatched rows, cancellation and CSV. Direct Google archive import remains unverified. | Pending | Pending | Pending |
| 22. **Prune records** | Require preview, recoverable archive and retrieval before considering pruning. No destructive legacy action authorised. | Pending | Pending | Pending |

## Evidence

Record build, role, date, expected and actual outcomes, redacted evidence and exceptions for each path. Test writes in isolation. Verify the recipient separately. Keep transport acknowledgement separate from delivery and from roster publication. Never infer success from a visible button. Retain role, date, draft and receipt protections.

[376](https://github.com/Gongshang-Primary/gsis/actions/runs/53112250034) passed 910 service and 385 browser checks. [378](https://github.com/Gongshang-Primary/gsis/actions/runs/53114844819) and [379](https://github.com/Gongshang-Primary/gsis/actions/runs/53115272340) each passed 912 service and 386 browser checks. These totals apply to their own revisions.

## SRC 259 and 260

Keep unsaved general notes within the same teacher selection. Match lesson notes by teacher, date, period, lesson ID, subject, class and venue. A changed period selection requires a fresh availability review. Do not silently omit notes on dates that have yet to be revisited. Do not persist anything before Submit. Test repeated review, separate teachers and dates, and one submission.

Recheck exact lesson identity on Submit even for a visited date. If a selected lesson has changed, warn before omitting the old note. Cancel must leave the report unsent. Never transfer text to a replacement lesson. Explicit clearing, blank notes and deselected periods do not trigger this warning.

## STAPLER acceptance for SRC 272 to 274

Enter from Home. Refresh dates and compare title, saved revision, confirmed revision, access and editing. Test an authorised SMC date and a different date. Check blocked changes on past, published, applied and locked plans. Move to an empty date. Verify that restoring the retained original leaves the new date independent. Reset, preview, restore, reopen and confirm the new draft. Verify that grants do not move.

Set a custom teacher and timings. Apply must reject incompatible schedules or unlinked active teachers. Suspend a partial block, inspect the mat and Pit, reassign, undo, redo and save. Compare the teacher and class views. Verify a matched file, changed teacher, wrong date and stale version. Check the lesson count after Apply and confirm no unplaced cards or markers became duties. Check the relief publication separately. Use synthetic fixtures for changes. Record Dot's build and hosted observations separately.

For explicit Class · Group, verify the two lookups and their counterpart labels. Check the focused worked formula at 200 percent text size after rotating the viewport twice.

## SRC 275 to 277 · 1 January 2027

[Run 53146763556](https://github.com/Gongshang-Primary/gsis/actions/runs/53146763556) at baa0de59 passed all 922 services and four regression shards. The formula check passed. The period selector in the Card Pit browser case timed out after 389 other passes. The corrected selector has an explicit accessible label. The 11 original STAPLER browser cases passed locally on the revised planner. The combined grids case passed separately with a synthetic date, including a 360 pixel check.

| Path | Additional isolated evidence | Remaining acceptance |
|---|---|---|
| 1 | Changed selection, repeated review, period overlap, restored draft text, proposed cover and changed lesson identity. | Verify a signed in report through confirmation and recipient review in isolation. Old reports may lack a lesson snapshot. |
| 7 | Dated approvals, expired grants, setup restore restrictions, retained setup, move, reset, copy privacy, individual and grouped recess, keyboard and drag, split blocks, mat reason, Pit and interrupted save. Test native, Classic 4.3 and V2 offline imports separately. | Compare Dot 381A with an identified build. Verify real school file compatibility with a private copy. Do not place restricted relief or absence reasons in ordinary subjects. |
| 10 and 13 | Class and teaching group views, full weeks, separate baseline and active timetable, hidden publication protection, exports and room boundaries. | Confirm school data read only. A copied planning seed cannot substitute for a dated baseline. |
| 12 and 21 | Filtered activity, published R charges, dated opening balances and Excel. | A publication does not establish completed relief. Check school totals and archive coverage separately. |

The changes do not transfer official Roster authority. Version checks, preview, save, confirmation, application, publication and delivery remain separate. Synthetic success leaves all hosted and end to end statuses above pending.

### Second review for SRC 275 to 277

On 1 January, PR 381 run [53148768001](https://github.com/Gongshang-Primary/gsis/actions/runs/53148768001) passed 963 services and four regression groups. The grid test sent a key during the read only preview. A delayed response reproduced 50 instead of 55 on the divider. Waiting for Finish editing passed twice. PR 382 run [53148921298](https://github.com/Gongshang-Primary/gsis/actions/runs/53148921298) at 39e42f63 passed 974 services and 408 browser cases. This evidence covers that revision only. Further review found unplaced cards without a period, a recess conflict for teaching groups, and absence merges across different relief choices. The corrected build has separate checks.

Additional synthetic checks cover private decision comments, lock replacement during administrator review, recovery on reload in the same signed in session, and restoring linked cover after reopening. Verify both the plan and the unchanged operational duties. Check empty custom classes, renaming, deleting and recovering their cards. Check hidden dates separately from available dates with blank rows. Use released school terms for statistical ranges. Never infer completion from a publication.

Dot 381A remains a read only check. Do not use a school plan to rehearse edits or use these fixture results as hosted acceptance. Legacy Roster remains official.

## Release evidence on 1 January 2027, Singapore time

1. [PR 381 at 6ac0c40d](https://github.com/Gongshang-Primary/gsis/actions/runs/53150671200) passed 963 service tests, 408 browser tests and four regression groups. The original Classic import regression also passed at baa0de59.
2. [PR 382 at be0817d7](https://github.com/Gongshang-Primary/gsis/actions/runs/53151170487) passed 979 service tests, 410 browser tests and four regression groups. It incorporates the Calendar and Inbox branches. V2 Worker version 2fb31327-934a-4184-b0c6-72ebc8ae4838 received 100 percent at 22:37 SGT. Verified 45 public files, nine routes and seven anonymous denials. Rollback version 29faeb73-e7dd-4733-8b7e-60eaf1d65c90. No change to legacy authority.
3. [PR 383 at 707dd3a7](https://github.com/Gongshang-Primary/gsis/actions/runs/53152080923) passed 1,002 service tests, 417 browser tests and four regression groups. Hold this build. A synthetic legacy plan lost class memberships, a group and empty classes on import. A class suspension missed the resulting shared lesson. Do not use school plans to test recovery.
4. Further synthetic checks cover consent before each peer request, cancellation and account change, preventing private details crossing teacher selections, reopened duties, dated allocation evidence, and checking interrupted saves without publishing twice. A local run timed out during browser navigation. All three tests in that file passed in isolation. Hosted acceptance and Dot 381A remain pending.

## Controls under review after PR 384

Use a synthetic plan for all changes. No school archive, account change or confirmation is part of these tests.

1. Restore a native plan containing a class, a second linked class, a separate teaching group and an empty custom class. Check either class parks the shared lesson exactly once. Check revision restore, Undo, recess, both weekly projections and the original grid comparison. The independent plan starting point is labelled separately from a day timetable.
2. Use a Classic teacher whose only lesson is on another weekday. Import only the selected day. Check the teacher suspension, the list of current lessons to remove and the reset of consent after a new file or relief choice. Classic limits are explicit. Recovery JSON retains links, empty classes and suspension markers that Classic cannot represent. Embedded workbooks are not imported.
3. Refresh absence markers with an active selection and an unsaved move. Revoke one weekday and renew. The weekly advisory requires verified source lessons and full week access. Linked relief providers do not count as regular teaching. Warnings never modify a duty or a quota.
4. In a phone viewport, open Plan tools, Edit cards and Grid and absences. Expand the grids, cancel a move and return. Check that changing a group for P2 and P4 leaves P3 and every room unchanged. Undo the whole change once.
5. Edit an unconfirmed lesson instruction and check it as another user. Confirm via a different officer. Preserve authorship privately. Recheck stale links and pending proposals. Use Lesson cover for confirmed lessons.
6. Import a local or selected Drive CSV into a draft. Confirm exact matched rows separately from saving. Keep blanks unknown, preserve weekly R and reject a wrong accounting year. The Drive tests simulate one chosen file. Direct access to the frozen Google archive is not established.
7. In System Health, inspect monthly scheduler records older than 30 days. Keep the original idempotency keys in place. Verify a month boundary, 51 or more records and a denied reader. This read only view does not perform archival migration or deletion.

[PR 384 at c28879bd](https://github.com/Gongshang-Primary/gsis/actions/runs/53154175193) passed 1,037 service tests, 434 browser tests and every regression group. The PR 383 hold also applies to that build. At 23:04 SGT the V2 Worker still served be0817d7 at 100 percent. No authenticated acceptance follows from these checks.

## Shared cover and STAPLER follow up for SRC 275 to 277

[PR 385 at a22613bf](https://github.com/Gongshang-Primary/gsis/actions/runs/53156098643) passed 1,074 service tests and all four regression groups. Of 458 browser tests, 457 passed. At 360 pixels the first teacher grid began at 721 pixels in CI. The next revision places the date beside Related pages and keeps the 700 pixel acceptance limit.

Run with synthetic lessons and separate test accounts. Earlier authenticated evidence does not cover this revision.

1. Join two PAL classes in one known room. One present teacher leaves no vacancy. Two absent teachers require one duty naming both classes. Check one charge and both identities on publication. Reverse the timetable rows and release either absence. Keep the archive intact.
2. Repeat with TBC and a list of rooms. Check each vacancy separately. Release a saved decision only after reviewing both classes. Reject attempts to republish or reveal an older unsafe snapshot, including when the current draft has changed.
3. Compare a class labelled 5B and a teaching group also named 5B. Verify that only the form gets recess. Check import, class and teacher grids, preview, undo, applied day, offline copies, exports, class conversion and recovery. Older ambiguous data needs the original source for verification.
4. Review supervision for two dates, one closure, a shared class, class aliases, a missing level and a missing start time. Retain prior commitments and show the affected periods before deactivation. Ordinary duty saves cannot amend calendar verification or invent class venues.
5. Limit directions to the same lesson member across class, group, level and period. Verify the recipient, history, acknowledgement and synthetic job. Recheck that old instructions and accepted peer decisions cannot move to another group with the same name. Saving settings must send nothing.
6. Open supported class and teacher ranges in Classic 4.3. Save and reopen the file. Reject unsupported targets without losing the draft. Preserve marker identity and private reasons only in a secure V2 recovery file.

Local focused run passed 127 checks. Phone layout was inspected at 320, 360 and 400 pixels. A full local run also exposed timeouts in the exchange browser tests under concurrent load. Repeat in isolation. Hold these revisions until CI and the reported absence conflict during STAPLER application are resolved. Keep legacy Roster official. No data migration or route change. Roll back V2 to the verified PR 382 version if needed.

## Applied timetable, linked cover and Classic workbook review

[PR 386](https://github.com/Gongshang-Primary/gsis/actions/runs/53156361856) repeated the phone failure in PR 385. PR 387 keeps the original limit. The two exchange timeouts under local load passed on a separate three case run. PR 387 still lacks the following controls.

1. Test as a date manager. Move a card into a reported period, undo, redo and refresh. The warning must follow the current draft. Retry a failed read. Validate an unlinked visitor before and after saving and correct it in the draft.
2. Add an absence after confirmation, then apply. Check both timetable absences and submitted reports, including a local teacher newly matched on this date. A changed subject, class, group or replacement must be blocked even when the identifier is unchanged. A room change or split period alone does not remove the original need for relief. Check recovery of an older version with the same rules.
3. In a sponsored session verify that no absence report, name from another date, private reason or period marker enters the plan. Compare the operational timetable before and after cancellation.
4. Review existing relief. Remove a replacement to the Pit, reinstate the original period and return displaced lessons. Undo, reassign, change period and reopen. Verify legacy links with missing evidence separately. Copy to a different date and check that references stay within the new plan. No planning links belong in operational lessons.
5. Open a Classic 4.3 file with both worksheets. Test an imported Even week override against the Odd sheet. If week evidence is missing, select the week explicitly. Compare teachers with blank rows against teachers missing from the workbook. Review keep and replace separately and cancel before any school save. Check that no workbook bytes leave the browser.

144 focused Node checks passed with synthetic data. The initial combined browser run passed 30 of 31. One test read the empty main element while the dialog was open. After checking the visible dialog instead, all eight absence browser tests and four workbook browser tests passed. Hosted checks remain pending. Use the existing Dot request for live evidence. Never use the uploaded school baseline as a test target.

## Dated supervision, publication and recovery

[PR 387 at 01ba005a](https://github.com/Gongshang-Primary/gsis/actions/runs/53158235741) passed all seven jobs, 1,118 service checks and 465 browser cases. [PR 388 at b8780517](https://github.com/Gongshang-Primary/gsis/actions/runs/53159713645) passed 1,152 service checks and four regression groups. Of 474 browser cases, 473 passed. On a phone the Approvals tab reached 99.86 percent visibility. The correction keeps a focus margin while scrolling and checks full visibility after resizing. Both phone checks passed twice locally. The staged Worker received no traffic.

1. Upload a synthetic alternating timetable. Check the complete form catalogue, confirmed rooms, a level with no break, a missing time and a manual week override. Inspect the Form classes worksheet. Reuse both weeks on new dates, prune and restore the catalogue entry, and reopen the weekly and STAPLER views. Preserve earlier uploads without recorded source links.
2. Set fixed and following recess rules for the same level. Check overlapping duties, closures and one conflicting lesson. Copy the date into a plan. Check that lessons remain in place. Move one aligned cohort. Compare both supervision lists as a manager and check sponsored access separately. Apply a confirmed version, then save a new draft and verify the first version remains in effect.
3. Check the period count and the duration in minutes. Check P0, P16, a missing time and a break against the wrong alias. Confirm that a custom label or a break alone cannot invent a form class. Reopen both offline files and compare exact supervision periods and rooms. Rehearse recovery from a synthetic copy. Reject mismatched applied versions and altered markers.
4. Import a native recovery file with a missing teacher and different period starts. Compare the two scopes, cancel, retry and undo. Additional teachers remain unlinked. Revert a saved setup and inspect the existing links. Check that a visitor cannot be applied as a school teacher.
5. Report an absence, then add another teacher after entering a private reason. Check the warning, cancellation and draft. Verify the explicit decision before omitting typed instructions. Move a report that needs no relief to another date. Keep that teacher’s choice and general note, with no transfer of lesson notes or colleague proposals. Compare an occupied activity with no class against a duty at the same period.
6. Review a lost publication response with shared classes. Verify once with the stored request. Avoid a resend. Check dated duty history, changed groups and superseded manual reasons. Confirm that the draft schedule has no publication or delivery effects. Compare incomplete and verified totals in each Statistics view and workbook. Preserve unavailable completion.
7. Compare weekly views with the field that changed hidden. Check a visible empty day, a hidden date, two unrelated groups with the same name and a numbered language group. Check the active week, original grid, PDF and Excel separately. A synthetic comparison of 1,248 group labels matched the legacy export rules.

The integrated local checks passed 140 services and an additional run passed 77 recovery, workbook and offline checks. The Roster scenarios and school sign in checks passed. Two test assertions were corrected for the Fields heading and Excel header offset. Timing failures under concurrent local load passed in isolation. Hosted acceptance remains pending. Legacy Roster stays official.

## Daily review and suspension checks on 2 January 2027

[PR 389](https://github.com/Gongshang-Primary/gsis/actions/runs/53162180743) passed all seven jobs at `33143bc1`, including 1,209 service and 505 browser checks. All four regression groups passed. Local navigation timed out in three cases under load. All three passed separately at the original timeouts, followed by the Roster and Google session scripts. Hold this build. Independent review found overlap and class retention problems outside that run.

The next candidate adds these checks to the acceptance paths.

1. **Report and review.** Compare every overlapping teacher and date. Open a report without lessons and change only its general note. Exercise stale updates and unavailable previews. A teaching group without a subject or a class cannot qualify a colleague for Combine. Check draft totals, unassigned periods, published and hidden views and the selected Excel scope on each duty date.
2. **STAPLER.** A move into an unused date must respect active requests. Expired sponsorships must stay expired. Try a teacher mat on a shared lesson and verify the other teacher remains. Try a class mat across two forms and verify the whole lesson parks once. Check a changed teaching group, a group left blank, shared classes with different separators, a partial block and a replacement lesson on a mat.
3. **Workspace.** Drag the middle handle across periods, then resize vertically. Resize the whole workspace. Close Card Pit, drag into it, reopen it and filter. Check Undo and Redo in expanded mode and both independent filters after redraw. Repeat on a phone. Verify all 17 period headings, empty form rows and recess rooms in the workbook.
4. **Recovery.** Open a mixed plan with lessons, suspension and recess through the actual legacy model. Verify ordering on return to V2. Require review after a changed card list. Keep original forms even after their last lesson or recess leaves the board. Verify supervision at the configured length. A custom class cannot establish a real form by itself. Test older uploads with no catalogue.
5. **People and duties.** Verify P0 and a partial day, duplicate names, existing assignments and the Singapore date boundary for ad hoc duty. Compare published gaps with the authorised planning view. Repeat after a stale or failed read. Recheck the personal timetable against a changed or inactive contact, hidden release and an earlier publication. Only verified participants should see a decline reason.
6. **Statistics.** Compare original unfiltered Classic summaries on the device. Check source coverage. An opening proposal must match the previous date, teacher ID and name. It must preserve weekly R. No local report proves school history or completed cover.

The integrated local run passed 301 service, recovery and manual checks. Three new STAPLER browser scenarios passed twice. Other focused synthetic checks included 15 absence cases, four availability cases, seven ad hoc cases, ten history and statistics cases and seven duty cases. These runs overlap. No authenticated acceptance is implied.

New private tables retain participant replies and account links for personal views of future publications. Earlier releases without links have no verified personal grid. Earlier manual assignments can lack attribution. A single native class name containing a slash or semicolon needs a rename before transfer. Back up earlier V2 records before repairing such names. Keep the original file.

Current V2 fallback is PR 382. Preserve its Worker settings, use a compatible version for rollback and retain all rows. No change to legacy authority, bindings, recipients, release visibility or the uploaded timetable is authorised by these tests. Keep request 381A open for the signed in browser. Direct historical archive reconciliation, storage policy, permission decisions and live evidence remain open.

## Independent plans and publication accounts

2 January 2027, Singapore. [PR 390 at a72cbbe3](https://github.com/Gongshang-Primary/gsis/actions/runs/53165465382) passed all seven jobs with 1,289 services, 543 browser checks and four regression groups. Cloudflare version 147 received no traffic. Hold it. A synthetic reassignment of the same staff ID to another login exposed earlier duty text and an acknowledgement. The same condition exists in the code deployed at PR 382. No live incident was observed.

Test the following in isolation. Preserve the school timetable, all existing publications and staff data.

1. **Publication identity.** Publish a quiet duty. Acknowledge it. Change the account for that staff ID. Verify neither the original nor the replacement can retrieve the old duty. A new publication must not reuse the other person's acknowledgement or disclose the old duty in cancellation text. Recheck hidden versions, duplicate accounts, retries and scheduled reminders.
2. **Older publications.** Upgrade from PR 382. Use only the original synthetic publication. Verify its data and acknowledgement remain intact. An older record cannot prove who held an account when it was published. Mark it accordingly. A later change of account must block access. Check the sealed recovery exclusions.
3. **Independent setup.** Start a named plan with no staff. Reject overlapping intervals before creation. Include a gap and a separate end of day. Test the last period on a 40 period plan. Confirm that nonstandard times or unlinked teaching staff block Apply. Restore school times and reload.
4. **Row and period changes.** Try class and teacher headings independently. Compare existing teams, recess and unplaced cards. Confirm new lessons cannot introduce a double booking. Check a split parked block, place one period in the final slot and undo twice. Retain a 240 character suspension reason in the planning files only.
5. **Import and recovery.** Review every uncertain teacher match. No automatic guess or duplicate mapping is acceptable. Clear prior consent on change. Restore times and names from a compatible native plan. Compare copies after reload. A lost response must not trigger another write.
6. **Availability.** Whole day absence blocks cover through the last represented period. Clock reports protect later slots unless the recorded times rule out overlap. Explicit school reports retain P0 to P16. Never invent a later bell time. Check both grids, timetable downloads, clashes, release and personal duties.
7. **Equipment.** Give a cart and an unrelated item the same display name. A booking must affect only the intended stock and any actual parent or child items. Verify the other borrower's view and the return verification queue.

Local evidence includes a synthetic upgrade from the deployed revision. Acknowledgements were preserved, both accounts were denied after reassignment, the Roster document remained identical and no delivery job was queued. Browser checks covered independent setup, both header actions, splitting a parked lesson, placement at P16 and undo. Inspected simultaneous grids at 320, 360 and 1220 pixels. Local fixtures are not evidence of signed in school use. The existing 381A request remains open.

For rollback, retain new tables, records and publication links. Prefer a verified build that understands the saved timing and identity records. Older versions cannot enforce those account checks or safely edit nonstandard plans. If service must revert, restrict affected workflows until the corrective release is verified. Do not restore an earlier database over current school work.

The full local STAPLER browser group passed 80 cases. A further phone check keeps the Select column readable in My absences. An administration check saved a new type, reordered it and verified available periods and privacy prompts as a staff member. Two service checks first reproduced a type with no selectable period and a clock change that caused the same outcome. All 31 rules and menu checks then passed. Inactive types can remain in history. Separate stock checks passed across 97 service and database tests, 33 browser tests and 920 synthetic combinations.

Hold for the next review. Investigate released lesson notes returning on a later report, identity changes during confirmation, shared absence previews, staff eligibility in STAPLER, retimed comparisons and weekly reuse after a skipped date. The first integrated service run reloaded the local Worker during a socket expiry test. Verify it again against unchanged code. Do not treat local results as hosted acceptance.
The unchanged socket expiry check passed in isolation, including a successful save by the second editor after expiry.

## Account changes and timetable continuity on 2 January 2027

[PR 391](https://github.com/Gongshang-Primary/gsis/actions/runs/53168864653) passed all seven jobs at `96b0b3d7`. GitHub reported 1,372 service tests, 570 browser tests and four regression groups. In the separate local run, 1,370 services passed. The silent socket check and offline STAPLER page load timed out. Both passed unchanged in isolation. The Roster integration and Google session checks also passed locally. Keep this build on hold. Changing a contact after peer acceptance and before first publication exposed the teaching instructions to the replacement login in a synthetic reproduction.

Use [the review steps](ROSTER-UI.md#reviewing-a-change-before-release) with synthetic data. Keep the original uploaded timetable untouched.

1. Upgrade a PR 382 database without reassigning staff. Check the same duties and acknowledgements after restart. Repeat with an email change, swap, inactive contact and statutory name correction. A replacement account must not inherit access. Verify draft release, accepted and pending requests, hidden and partially released publications, and the original requester. Older drafts without evidence of ownership require officer review.
2. Confirm shared lessons in both teacher orders, including class and TG labels that match. Release one period. Reconfirm the remaining lesson. A retired proposal, request or instruction must stay retired. Compare the original and current instruction authors, the active receipt and any later cancellation. Never infer a missing editor.
3. Compare the matching weekday and period after a five minute retiming. Restore school times and recheck the original card. Test unplaced and linked lessons in the revision table. Compare the actual day workbook and the separate administrator week workbook. Verify the missing weekday, source dates, opposite parity exclusion, active replacement, visible suspension and absent reason.
4. Test the recovery rehearsal with the report owner, recipient, instruction editor, instruction action and linked account changed independently. Reject inconsistencies even if the inventory matches. Preserve earlier archives without these tables. No production recovery or notification dispatch is part of the rehearsal.
5. Compare the saved source against selected working days and independent local drafts. Test duplicate names, aliases, parked recesses, skipped dates and conflicting timetable revisions. Keep the original school and live browser columns open until authenticated evidence exists for this build.

### Recovery after a link or time change

Independent review of `40f8304d` verified five earlier STAPLER failures. It also found that the same local teacher alias could point to a newly linked name when a previous draft was reopened. Repeat with a guest, a changed link under the same name, a previous cover teacher and an edited period end. The comparison must use each copy’s own labels. Do not allow direct reuse when the staff link, period settings or class list no longer agree. Keep the local download available subject to current access and a verified setup. Seven local history tests and two Chromium cases passed for this correction.

An isolated PR 382 rollback could reopen older private duties to a replacement login. It also cannot save a plan with a parked recess. Prefer a compatible corrective build. Do not resume the affected routes under a reader that cannot enforce the current ownership or understand the stored planning records.

### Drag stability and timetable presentation

[First PR 392 run](https://github.com/Gongshang-Primary/gsis/actions/runs/53172844819) at `40f8304d` passed 1,524 service and 603 browser cases. Eight browser cases failed. A new warning shared a live region selector with the move result. Starting a drag could open the selection toolbar and shift the grid before the browser accepted a drop. A read only timetable without a signed in user also tried to read the account preference key.

Retest the original click and keyboard clashes, grasp both tiles of a recess, drag a shared lesson with the toolbar collapsed, and drop on the original cell. The grid must stay still until the drop. A cancelled drag must leave the board and undo history unchanged. A timetable without an account must work without using any other account's preferences. All 17 targeted local movement tests and the isolated timetable scroll case passed after correction. Two local Calendar checks timed out under load and both passed separately without changes. Independent review of `bf993c0f` passed 61 checks on recovery, recesses and workbook output. The latest combined run remains a separate gate.

### Source timetables, period changes and saved evidence

1. Use a synthetic two week timetable. Select a single date. Check the optional full source before saving and again after a restart. Compare periods, teacher and class labels, TG, skipped days and printed output. An old import must never acquire invented source days. Confirm that staff and planners have no access to the private source.
2. Report P3 and P4. Narrow the saved reason to P3. Editing must show the missing period before any removal. Repeat with unconfirmed instructions, a colleague proposal, an oversized multibyte batch and an interrupted response. Large historical receipts must still replay without changes.
3. Compare the same automated allocation with and without the extra explanations. Preserve every assignment, cutoff and unfilled period. Inspect hidden drafts, the first visible issue, corrections, personal charges and carried acknowledgements. Recover an interrupted opening command using its original receipt. Keep unverifiable history distinct from zero.
4. Interrupt a STAPLER save. Have a second planner change the room and subject. Choose the local subject, retain the online room and confirm that no save occurs until requested. Recheck shared cover links, duplicate labels, changed times and a lost editing lock. Clear a phone search after selecting a card and check that the same source is still selected.
5. Inspect the first and second monthly pages with equal timestamps and a Singapore month boundary. Reject a different record type, month or actor on the next page. Repeat Inbox recovery with a delayed first reply and a racing retry. Count provider stub calls and receipts separately.

Local evidence includes 50 paired allocator runs with unchanged results and 52 synthetic Inbox checks. The native browser cancellation case preserved the selected card, both timetables and undo history. The 360 pixel view showed two complete rows in each expanded pane. Authenticated school evidence, full regression checks and release confirmation remain separate.

### V2 verification on 2 January 2027

[PR 392 at 38eec7b5](https://github.com/Gongshang-Primary/gsis/actions/runs/53174822532) passed all seven jobs including 1,525 service checks and 613 browser cases. Version 149 took V2 traffic at 01:57:05 Singapore. Three manual scripts had paths as media types. The upload now derives media types from extensions. At 01:59:37, version 150 replaced it with identical Worker and asset bytes. Cloudflare deployment `14f21302-f932-4897-b65b-a95447b65411` serves version `47bd8e67-4312-4576-a7a3-70b96c2b26df` at 100 percent. The runtime and all 24 bindings matched. All 45 public assets and all 42 manual media types passed. Chromium replay of the eight hosted documents with their returned types opened the directory and STAPLER chapter at 360 and 1280 pixels. Seven protected routes returned 401 without a session.

Do not rollback to a build with earlier identity behaviour or the incorrect guide media types. Keep legacy Roster official. Use Dot 381A for signed in UAT. Before PR 393, avoid editing an absence after a change to its permitted periods.

[Initial PR 393 check](https://github.com/Gongshang-Primary/gsis/actions/runs/53176255382) passed 1,621 service cases and failed an Inbox routing fixture without an email. The fixture now supplies a synthetic signed in account. A separate test confirms a role alone cannot resume anyone’s conversation. Both passed locally. The manual route also checks document media types independently of the upload process. An earlier local snapshot without the baseline dialog correction passed 1,482 selected tests with one failure. The corrected baseline file passed all 33 cases. Role and recovery review passed 406 synthetic checks. Confirm the combined revision before release.

For interrupted STAPLER changes, split P2 out of P2 and P3 on two copies. Move P2 to P5 in one copy and P6 in the other. Require a comparison of the complete copies. Neither planner should see a conflict free combination of all three periods. Repeat when just one planner moves P2 and the other edits an unrelated lesson. Both changes should remain in the preview. Verify the saved revision stays unchanged until a separate save.

Print the original odd and even weeks. Check the selected teacher or class, source, week and period range on each page. A standard week with P0 to P16 should use one landscape sheet. Check P0 to P39 across three sections without dropping the last lesson.

### Review of active workflows · 2 January 2027 SGT

Use an isolated school and two independent logins. Record the build, role, date, chosen controls, expected outcome and actual outcome for each step. Keep historical failures and rerun evidence separate. The tests in this section do not authorise changes to a live school.

1. Use [Report Absence navigation](tests/report-navigation.test.mjs) to delay a page change, then continue typing. Keep the teacher, selected periods, colleague choices and notes on screen. Discard once and verify the next user sees none of that draft. After a lost reply recover only the receipt reference. The browser may suppress the unload warning until there has been an interaction.
2. Compare [saved instructions](tests/roster-saved-instructions.test.mjs) with a changed class, group, room and teaching team. Keep the original lesson evidence separate from the current projection. Try 8,000 and 8,001 units of teaching text. Check omission, an intentionally blank note and the separate private duty notes. Reopen a long report, cancel it, then retry the same receipt. Verify no partial write if the receipt or a future single cancellation would exceed its limit.
3. At phone width, follow [the cancellation checks](tests/absence-calendar.test.mjs). Select 367 future calendar entries across pages. Uncheck one, read the 366 remaining dates, addresses and times, then verify both the excluded entry and a different account remain. Check Lesson cover separately.
4. Change a published relief start or end. Check the teacher, both times, acknowledgment and release review. The same login must acknowledge that assignment again. A different login must see neither the earlier duty nor its instructions. A quiet change pauses reminders for affected periods. Check [notification tests](tests/wa-roster.test.mjs) with a provider stub only. At 751 units the notice must direct the recipient to My Relief Duties without quoting the lesson text.
5. In Shared STAPLER compare a reset with a new plan containing different lessons. Check both teacher lists and any links that changed under the same name. Filter [saved grids](tests/stapler-revision.test.mjs) and inspect the Card Pit and mats. Check that a version preview leaves an interrupted local copy available. A stale or unauthorised request must fail.
6. Try a shared class, a standalone group and a teacher without a class in the same period. Review and save from the Classes grid. Check only lessons with class rows changed. [Period scope](tests/stapler-period-scope.test.mjs) and [comparison](tests/stapler-split-comparison.test.mjs) cover split transfers, empty class rows and matching names. Try pasting 500 and 501 character subjects, group labels and rooms. Verify no silent shortening.
7. Export a planned week using an administrator in the synthetic school. Compare the original week, dated import, teacher aliases and school clock. Replace the import or introduce a different teacher with the same name and verify the week export stops. The dated plan workbook remains available. See [week evidence](tests/stapler-week-proof.test.mjs).
8. At [school scale](tests/roster-stapler-native.test.mjs) recover 140 teachers and 1,960 long multilingual lessons. Compact V2 recovery supports up to 32 MiB, with an older version warning above 8 MiB. Native and embedded Classic formats retain their separate checks. A JSON file grants no access and restores no live duties.
9. Check [printed workbooks](tests/stapler-print.test.mjs) in the ExcelJS browser library shipped with GSiS. Verify P39, repeating headings and the Full text sheet by source cell and part number. Reassemble a cell longer than 32,767 characters including supplementary Unicode. The Node distribution of ExcelJS split a character at a 16 KiB boundary in a synthetic test. The browser distribution preserved the actual XML and reopened text. At more than 25,000 extra rows, stop and use the recovery file. Check physical pagination separately.
10. Select a team member in one grid and switch to the other member. Only the chosen teacher card should be pressed. Opening the linked displaced lesson in the Pit must route to Review existing relief. For a filtered level recess move check every class, both times and displaced teacher teams. Cancel must preserve the plan and undo history.
11. Publish P3 for 08:30 and then change the school setting to 08:45. At 08:35, check Shorten or cancel, allocation and the next publication. A period already started must remain closed. If publishing would change a started period, show the previous clock for the entire day. Check later timed absences against that clock. See [issued hours](tests/roster-issued-hours.test.mjs).

## Planner, absence and school operations · 2 January 2027 SGT

Use synthetic copies. [Dot 381A](https://docs.google.com/document/d/15y3RLRg9VvZpEjWzLgikpIm1LfRgUZFOuyoy8KFFSKo/edit) covers the signed in school view. Keep that check read only and avoid taking an editing lock.

1. **Suspension dates.** Rename a confirmed plan. Cancel first, then save. Check that the lock begins only on save and ends before the refreshed list. Repeat during another editor’s lease. Preserve the original date, version, confirmation, applied timetable and teaching rows. An applied date has no move, reset or delete action.
2. **Card Pit.** Filter the teacher grid, close the Pit and park a lesson. Choose Focus Pit, search by teacher or room, select a card, then Show grids. Place the lesson and undo. Verify the filters and original collapse choice. Dropping an unplaced card into the Pit again must do nothing. Check phone and expanded desktop grids.
3. **Changes.** Split one lesson. In Teacher and time changes compare exact intervals with Day start. With duty access compare Current Roster separately. Count a changed interval once per teacher even if one lesson became several cards. Flag missing identities, stale times and overlaps.
4. **Recovery.** Interrupt a save after the server accepts it. Try changing date, refresh and verify the version. Repeat with a full browser store. Return to dates, cancel sign out and check the draft. A confirmed sign out clears recovery copies. A stalled plan read still allows sign out.
5. **Report Absence.** Merge P2 and P4 with P4 and P6. Expect only P2, P4 and P6. Check which instructions and proposals stay. Cancel before accepting a discard. In Edit own arrangements change one proposal. Check the receipt after a lost reply, other proposals, instructions and original author. No request, assignment or notification follows this edit.
6. **Hours.** Move one bell between reports. Compare the hours recorded when each period was added with current hours. Old entries with unknown hours must remain unknown. Repeat a save and rehearse recovery in both storage formats.
7. **Statistics.** Change a draft teacher name after publication. As Admin check the earlier name in Activity details, filtering and both exports. Compare an unfiltered Classic matrix with a name change and equal totals. Compare JSON with empty, unknown and missing absence records. Check identity, dates, last relief date and the workbook separately.
8. **Venues and equipment.** Try moving the first recurring booking past a pending date and reversing the order. Amending a pending occurrence cannot approve it. Recheck older reordered series, reassigned bookings, room owner decisions and special rooms. In OVERLORD verify that isolated loans cannot be edited and that a later collection declaration keeps its borrower. Ordinary booked loans remain editable.

### Sign out and bell changes · 2 January 2027 SGT

1. Keep a local edit in this tab. Reload and delay the initial Roster response. Decline Sign out. Expect one warning, the retained draft and no logout request. Accept once and verify this tab clears. A clean tab can still leave during a slow read.
2. With an editor open, change P2 from 08:00 to 08:05 in an isolated instance. Keep the same Roster revision. Refresh plan. Expect a school times warning, access to download a retained copy and no comparison or new editing action. Verify the same outcome on lease renewal. Refresh Roster to review the new intervals. A preview, save, confirmation or Apply using the earlier clock must stop before committing. Check earlier clients separately since they omit the clock.
3. Local checks reproduced the unguarded startup and a false empty comparison at 0a85c9cc. After correction 285 focused Node checks and five Chromium cases passed, including sign out before startup completes and the plan refresh. Authenticated checks and a real bell change remain outside this evidence. Keep version 155 at zero traffic.

### Allocation, class changes and recovery · 2 January 2027 SGT

1. As Admin and the dated officer, compare the same day against the latest published Deploy records and matching Contacts edition. Check MK, SL, SAT, OSO, inactive staff and someone with no directory record. New relief checks use staff IDs. A missing record alone is not a classification. An inactive person who meets the dated ad hoc rules can cover only the selected periods. A category exclusion still applies. Check manual, scheduled and automatic cover, Combine and peer review. Inspect a retained assignment after a role change. It must remain readable and must not be newly published without resolution. Check a hidden publication after removing a teacher from the draft, or setting Excluded.
2. Before Auto, capture a limited weekly balance, consecutive cap and a block with a retained duty. Check the layer, remaining gap, ranking score, period checks, retained period and final choice in the saved review. Count overlapping reasons separately from people. Verify no private reasons appear in a published log. Older records do not gain invented evidence. The current rotation is within a run. Cross date policy awaits an owner decision.
3. Delete a custom class from a two teacher P2 to P4 lesson in an isolated plan. Count six tiles in Classic JSON. Place the block from Card Pit and verify its remaining classes, group and length. Repeat for P2 and P4 and a previously parked block. Check Undo before saving a bulk edit. Replacing a class and filling blanks in one edit cannot reuse a newly vacated cell. Test same label class and group, a 501 character field, recess aliases, Resume and a split beyond the card limit. Rejected edits must leave a valid recovery copy.
4. In Compare day timetable, remove the first and a middle class. Focus Pit, select a card and choose Show grids. Tab reaches the first current row. Arrow keys skip previous rows. Enter or Space on the Pit parks the card. Nested buttons retain their normal action. Repeat expanded, with both grids and after filtering.
5. Import a Classic plan with forms 4A and Orchid at level 4. Include a custom 4 Dance break. Review a common recess move using the dialog, keyboard and pointer. Only the two actual forms move as a level. Reopen the saved revision, copy it and compare Classic and V2 recovery files. Earlier files without explicit form information retain their documented fallback. Test standalone and single class moves separately.
6. An older tab can lack the hours required for Apply. Expect a request to refresh before any operational change. Download local edits first, refresh Roster and review the latest clock, placement and existing relief. No older tab exemption. A confirmed version remains available for review.

### School operations checks · 2 January 2027 SGT

1. In My bookings, use a synthetic series with two occurrences on the same date, one moved room and a declined booking. Filter the table and choose Cancel remaining on the later time. Review every affected date and room. The earlier booking must stay. Change one occurrence in another session and confirm the stale review cannot cancel a different set.
2. Check Approvals as an assigned Power User after a room leaves Deploy. A pending item can still be declined. It cannot be approved for a closed room. An unrelated Power User sees no request details.
3. In Calendar, edit an event or series and open Delete. Cancel and Escape must retain the editor and the changed fields. Confirm removal only on an isolated copy.
4. In OVERLORD and Venues, type the year one digit at a time. Clear a required date. Do not silently switch to year 0002 or keep results under an empty date. Check an unknown borrower and Clear filter independently of an empty inventory.

## SRC 280 and 281 · Original STAPLER editor and daily comparison

Candidate built from [the legacy workspace](../roster-update/public/roster-stapler-ui.js) and [V2 services](server/roster-stapler.mjs). The [workflow guide](ROSTER-WORKFLOWS.md#src-280-and-281--connecting-the-original-editor-and-daily-comparison) separates original controls from V2 account, lock, version and publication rules.

1. Verify a dated plan under Shared STAPLER. Check both grids, lesson cards, search, teacher and class bulk changes, Pit, splitter, top and bottom period axes and individual and whole cohort breaks. Check unplaced cards after conflicts. Test a planned guest, custom class rename and deletion and an explicitly linked cover before saving. No planning action should change a published day.
2. Test manager, approved planner, another tab and revoked access independently. Check an interrupted save with an actual receipt before continuing. Test a new teacher on only one period of a shared lesson. Check that team members, other periods and original identities survive save and reload. Check both exported worksheets and reimport one date. Review any records identified as requiring Plan management.
3. Compare My Relief Duties with the original two row timetable for Singapore today. Select another date. Check P0 to P16, time alignment, missing links, ordinary lessons, original baseline, changed times, suspended lessons, reported absence and combined relief. Compare a verified empty Saturday with unavailable evidence.
4. Authenticated acceptance remains open under Dot 381A. Use existing visible records only. Do not acquire a lock, edit, upload, publish or send a message for this check. Synthetic evidence is separate.

Local evidence includes 1,759 service checks on an integration snapshot, the Roster and Google session scripts, 14 Chromium cases and two further browser checks including revoked access. One later test exposed ambiguity in historical custom class names with a slash. The correction passed 109 focused service checks. A school scale browser case verified 100 teachers, 40 classes, 480 lessons, five recess cohorts, aligned scrolling and undo. None of this establishes deployment or production acceptance.

Rollback should remove the editor entry and daily projection together with their build integration while preserving stored plans and links. Retain support for explicit class changes when recovering pending encrypted drafts. Never roll back the school database to undo a screen change.

## SRC 280 and 281 · Original planner corrections and daily duties

The original editor exposed two defects in additional synthetic review. Applying a Class POV period change also edited a standalone group and a classless briefing. Save, Confirm and Refresh left row inputs and period arrows disabled. Hold the first editor candidate even if its existing checks pass.

1. [Dated plan browser cases](tests/roster-stapler.spec.js) use a synthetic SQLite service. Verify preview makes a read on opening and another on refresh, with no recovery request, acquisition or write. Verify the editor and preview both stop on a stale clock. Check a blank plan, keyboard focus, storage failure, retained comparison, both grids after saving and the administrator week workbook.
2. [Period scope](tests/roster-classic-bulk.spec.js) checks the preview count, search scope and saved excluded lessons. [Classic transfer](tests/classic-plan.test.mjs) checks a split lesson transferred between teachers and periods, with no invented link for an ambiguous older fragment. [Comparison](tests/classic-comparison.test.mjs) distinguishes verified literal class names from separate memberships. A renamed class with no matching row may be listed under Cell differences only.
3. [Weekly load](tests/stapler-workload.spec.js) recalculates on Pit moves and removes unsupported figures after access changes. [Week file checks](tests/classic-files.test.mjs) include a changed draft during workbook generation.
4. [Personal duties](tests/roster-personal-duties.spec.js) compares the five columns with the original renderer. [Cancellation checks](tests/roster-cancellations.test.mjs) require recorded visible publication history and verified personal links. No historical instructions are inferred from a newer report.
5. [Absence review](tests/roster-review.spec.js) and [report continuity](tests/roster-report-continuity.spec.js) check saved outcomes, retries, editor evidence and retained filters. [Venue checks](tests/venues-board.spec.js) cover the narrow phone toolbar, recurring dates, conflicts and cancellations.

These fixtures do not establish authenticated acceptance, delivery or historical coverage. Keep Dot request 381A open. Legacy Roster remains official.

## Laptop planner and report selection

1. [STAPLER school fixture](tests/roster-stapler.spec.js) checks the 100 teacher and 40 class plans at 1920 by 1080, 1366 by 768 and 1366 by 900. Both grid panels and Card Pit must fit vertically on the laptop. Keep period scrolling synchronised. Expanded details may take a full row.
2. [Report selection](tests/roster-review.spec.js) verifies that omitted text is absent in the submitted command and the saved SQLite rows after adding a teacher, extending dates or shortening dates. Preserve matching notes and a valid colleague on the remaining day. [Navigation](tests/report-navigation.test.mjs) checks role changes, sign out and uncertain receipts.
3. [Personal history service](tests/roster-personal-history.test.mjs) and [browser](tests/roster-personal-history.spec.js) check the current teacher, visible publication history, pagination and receipts. Earlier Google records, old teaching instructions and provider delivery cannot be inferred. No retrospective acknowledgement or notification is created.
4. Revert the V2 Worker version if needed and retain school data, receipts and publishing authority. Repeat Dot 381A read checks on the actual serving build before accepting live behaviour.

## SRC 280 and 281 · Dated planning checks · 2 January 2027 SGT

1. Confirm revision 2, save draft 3, preview each. Check the original subjects after refresh. Confirm a newer revision in a separate fixture. An obsolete preview must stop. Check that an earlier applied revision is still distinct. No preview may take a lock.
2. Remove an SMC sponsor through individual duty editing and through a duty period. Restore the officer. Pending and approved requests must stay expired. A fresh approval needs a new editing session. Preserve independent authority. An interrupted duty save must leave the earlier state intact.
3. Verify both class markers for a linked group, an unaffected second group, an individual recess spanning two periods, a partial suspension, the Card Pit, undo, redo and a fresh online read. Keep the working day unchanged.
4. Compare an amended and a suspended ordinary lesson against an imported timetable on a new release. Check exact identity, reused dates, a damaged import, an older release, a withheld date and an unrelated account. Confirm the final column matches across linked teachers on an extended day. Keep the release validator that understands the optional private original lesson list when restoring or rolling back.

## STAPLER date receipts and offline review · 2 January 2027 SGT

1. Open a date change after another editor starts. Verify the action is blocked before submission. Drop a reply after a move and inspect the exact receipt. Drop a reset before it arrives. Never report the missing reset as complete. Check both outcomes against fresh dates and the unchanged school day.
2. List current and upcoming applied dates for a matching account, including older visible suspended releases. Change the date picker before opening a listed date. Check that the chosen date controls the comparison. Removing the link removes personal access. Withholding relief leaves an independently applied grid visible.
3. In the original planner move one synthetic lesson. Download the Classic 4.3 file and recovery JSON. Undo. Import each file after review. Check the moved period, absence of school identifiers, and zero online writes. Confirm a group suspension prevents a lossy Classic export.

## Original planner through the built V2 Worker · 2 January 2027 SGT

1. Run the [local Worker cases](tests/roster-stapler-worker.spec.js) with the standard Playwright configuration. The host is restricted to the local school. Create a standalone day with a synthetic teacher and class. Move the lesson from the Pit into P4. Verify exactly one draft save, no confirmation, and both grids in a fresh browser context using only dates and read.
2. Open My Relief Duties with a different date selected. Check the personal request uses Singapore today, the heading row has 17 periods, and both aligned rows remain visible with the missing evidence warning.
3. Use the [populated comparison](tests/roster-personal-day.spec.js) to compare every rendered cell against the Classic renderer. Check the absence, relief, changed lesson and usual baseline. This verifies synthetic records only. Dot must verify the actual signed in view separately.

## From planning to the published personal timetable · 2 January 2027 SGT

1. Use [an applied plan](tests/roster-personal-applied.mjs) to acquire the original day, move Math from P3 to P5, save, confirm, Apply and publish locally. Compare P5 above P3 in [My Relief Duties](tests/roster-personal-day.spec.js). Two Contacts share a name. The second account must remain empty.
2. Move the P2 bell five minutes before Apply and separately before publishing. Only P1 and P2 lose their reference. Move the entire day 30 minutes. P0 must now compare with the original P1. An edit after publication cannot move any issued times. Reject altered original hours in [rehearsal](tests/roster-recovery.test.mjs).
3. In [Preview STAPLER](tests/roster-stapler.spec.js) open a past day as a manager. Toggle the original card under both grids. Require a read without editing, Apply, live absences or a lock.

## Starting from an uploaded week · 2 January 2027 SGT

1. Use [an original and a reused date](tests/roster-baselines.test.mjs) in odd and even weeks. Keep the uploaded lesson and amend the working day separately. Check teacher and lesson totals, the week, reuse status and the difference notice.
2. Test [Preview upload](tests/roster-stapler.spec.js) at 390 and 1366 pixels. Open and refresh the original teacher and class grids. Verify that the only calls are the dates list and three reads. Confirm there is no plan or lock. Cancel both starting choices. Verify again.
3. Only in the synthetic school, choose Start from uploaded baseline, then Start STAPLER. Check a single acquisition, neither Apply nor publication, and both grids on reopening. Compare with Copy these lessons once in a separate school. The edited working day remains unchanged in both.
4. A sponsored planner retains access to the dated plan. Only a manager can select the source upload. Missing or changed evidence and another planner starting the date must block the reviewed action. Do not switch to another source automatically.

## Administrator fallback and edited sources · 2 January 2027 SGT

1. Repeat the [publication journey](tests/roster-personal-applied.test.mjs) on a day with no separate week import. Open the teacher, class, directory and all staff views as Administrator. Check the original P3 lesson and the applied P5 lesson. A missing, invalid or repeated starting bell must never prove a personal match.
2. Compare an edited working day with the original upload. Cancel the working choice. Verify there is no plan. Repeat, choose Start from working day and inspect both grids. Check the source label and ensure the original upload has not changed.
3. Mark an isolated day unverified. The [service](tests/roster-stapler.test.mjs) permits saving a draft and confirming the intended plan but must block Apply pending a calendar and timetable check.

## Report Absence and saved proposals · 2 January 2027 SGT

1. Open [Own arrangements](tests/roster-arrangements.spec.js) with 100 colleagues. Scroll to P16 and the last person. At 320, 390 and 1366 pixels verify the teacher name, period, absent lesson and eligible colleague remain aligned. With little room the lesson must scroll away before it blocks the last colleague.
2. Select Provide cover in P15 and Combine class in P16. Check the earlier choice, narrow the list and refresh. Remove one from the matrix and check keyboard focus. If the colleague’s class changes under the same ID, require a new choice. Keeping a draft sends no request.
3. On an existing report, verify that a changed review clears draft selections. Check [the separate Before and After review](tests/roster-saved-instructions.spec.js) and save only in a synthetic school. Live checks remain read only.

## SRC 280 and 281 · Restoring an archive and comparing fields · 2 January 2027 SGT

1. In the [synthetic archive journey](tests/roster-stapler.spec.js), reset a saved revision and open the retained copy. Check teacher and class grids together, Card Pit, suspension mats and totals. Restore stays disabled until the reviewer checks the archived and current revision numbers. Type a name and press Enter even after checking the box. Require zero restore requests. Choose Restore revision and require one reviewed request. The earlier draft stays recoverable.
2. [Service checks](tests/roster-stapler.test.mjs) must reject the older implicit request. A deleted date must lead to its retained plan with no option to start over. Never perform a live restore for verification.
3. [Daily comparison](tests/roster-personal-baseline.test.mjs) must distinguish a literal class named TG Blue from the teaching group Blue even when room and subject are identical. Verify subject, class, venue and teaching group in order for a shared class and combined relief.

## SRC 280 · Saved dates, uploads and history · 2 January 2027 SGT

1. On a saved date choose Preview upload, refresh and close. The [390 and 1366 pixel journeys](tests/roster-stapler.spec.js) require two reads, both original grids and no lock. Preview STAPLER remains the separate saved plan. Never start a second plan to compare the upload.
2. [Source selection](tests/roster-baselines.test.mjs) must select the exact uploaded odd or even date, including reuse. For an applied day, verify the original class and P5 recess while the applied class and P6 recess stay untouched. Verify missing uploads, stale versions, a retained blank plan, an existing lock and sponsor scope.
3. In History a date manager can inspect an earlier revision while another editor is active or after the date passes. Compare the saved cards, teacher links, grids, Card Pit and mats. The observer must see no restore control. Only a clean active editor can use Review and Restore as draft.

## SRC 280 · Starting the working timetable · 2 January 2027 SGT

1. With a matching upload and again without any upload, open Copy these lessons once. Check the date and counts, then cancel. Require a date list read, a plan read and no creation or lock. Start again. Require a single acquisition and both original grids. Exit to Suspension dates and verify release.
2. For Plan management, explicitly choose Stay in plan management. Run the existing [grid and recovery cases](tests/roster-stapler.spec.js) through that control. A change in the teacher list alone must count as a difference in [the source check](tests/roster-baselines.test.mjs).
3. Check the label on a past date that was never published and on a date after Apply. Neither status demonstrates publication. Inspect the prior version on History. Reset a confirmed draft only in a synthetic school. Verify Originally confirmed, then verify the recovered draft needs fresh confirmation.

## SRC 280 · Original grids after every start · 2 January 2027 SGT

1. Check a date with teachers but no lessons. Choose Start blank and cancel. No plan or lease may exist. Repeat and accept. Both original grids and Card Pit should open. Confirm the suspension list still includes eligible teachers.
2. Copy a confirmed day and create a named standalone plan. Check After starting in both reviews. Open STAPLER should be the default. Choose Stay in plan management to check staff and timing before opening the editor. Confirm neither route changes the working timetable or releases staff duties.
3. In a synthetic school with P16 at 23:50, [check both grids](tests/roster-stapler.spec.js) in upload preview and the saved plan. The day ends at 24:00 as in My Relief Duties. Check that an invalid school day ending before 07:30 cannot create a saved date or lock it. Valid standalone hours still work.

## Roster storage review · 2 January 2027 SGT

1. Use [read only SQLite fixtures](tests/roster-storage-breakdown.test.mjs) with multiple parts per revision, upload and publication. Check bytes, empty tables and an earlier installation. Only an administrator may receive totals. The response must omit stored contents and identifiers.
2. In [System Health](tests/roster-ui.spec.js) at 360 pixels open Storage and monthly checks. Select Storage breakdown, then switch back to scheduled checks. Verify the table clears on every switch, a mismatched total and a change of access. Retry a valid result. No write, deletion or change of retention is expected.

## Shared class moves and baseline source · 2 January 2027 SGT

1. [Move one shared lesson](tests/roster-classic-bulk.spec.js) by click, drag, keyboard and Card Pit. Both classes and the teaching group must remain. Keyboard focus should stay in the destination row. Cancel a move to an unrelated class, then accept and undo it.
2. [Use V2 transactions](tests/roster-stapler.spec.js) to save, confirm and refresh a shared lesson from a synthetic upload. Check both original cells, both new cells, the saved membership, unchanged working day and absence of publication. Type a year in both date fields. Reject partial values without a navigation or loss of the lock.
3. In the original editor, press Enter while editing a whole period with filtered rows. Require a preview and no draft. Apply a teacher row edit and a class row edit including parked cards. Check one undo restores all affected cards.
4. [Compare issued lessons](tests/roster-personal-day.spec.js) with an upload and an edited working start. Check each label against the frozen evidence. The Classic comparison rows must agree with the issued hours and cells. Older releases should remain readable without claiming a source.
5. [Check recess](tests/roster-stapler.test.mjs) with P16 ending at midnight and with a date change to a different recorded default. Keep the original date intact on rejection. Check [storage totals](tests/roster-storage-breakdown.test.mjs) against unidentified fragments and null details without changing the source.

## SRC 281 · The Singapore day changes while a page stays open

1. In [My Relief Duties](tests/roster-personal-day.spec.js), open Sunday before midnight with Monday already selected. Advance the clock into Monday in a visible tab, then repeat with a hidden tab. The comparison must load Monday once, keep focus and show the same columns and cells as Classic. The working date must remain unchanged.
2. With [two released duties](tests/roster-personal-duties.spec.js), keep the Sunday receipt open. Check Today and Past duties after midnight. Only the original Sunday publication may be acknowledged. Advancing the clock alone makes no acknowledgement or other write.
3. In an [isolated recovery rehearsal](tests/roster-recovery.test.mjs) include a working day falsely marked as an upload and an ordinary day carrying a STAPLER source. Stop on each discrepancy. Repeat with a missing lesson list and an incorrect baseline date. [The personal view](tests/roster-personal-applied.test.mjs) must still show the valid upper row without labelling an incomplete original. A legacy release without the marker remains supported.

## Roster startup · 2 January 2027 SGT

1. Open SMC Duty Roster on a fresh local school. [Require a single client script](tests/roster-startup.spec.js) through the first Add duty period control. Return Home, then open Shared STAPLER. The editor and spreadsheet tools must remain unloaded while viewing dates.
2. [Exercise both duty roles](tests/roster-lineup.spec.js) with the original timeouts. [Open the original grids](tests/roster-stapler-worker.spec.js), save in a synthetic school, reopen in a new tab and check both personal rows. Verify the local Worker serves the generated version. Keep local request counts separate from hosted latency.
3. Rebuild on a clean checkout. Run the other suite apps through their own entry points. The production mapping applies only to the Roster client and keeps the same response headers.

## Original STAPLER on laptops · 2 January 2027 SGT

1. [Open the 100 teacher and 40 class plan](tests/roster-stapler.spec.js) at 1280 × 720 and 1366 × 768. Keep the written date, both grids and Card Pit visible with checks collapsed. Verify at least 176 pixels of class grid height. Expand a comparison and read its details.
2. On a short laptop use the bottom resize handle. Arrow Up stops at 416 pixels. Arrow Down adds 100 pixels. Check the accessible value against the rendered height. At 900 pixels tall the minimum returns to 460.
3. Add a custom class break. Save the draft in a synthetic school. Drag the break to P7, then Card Pit. The destination must be reachable before beginning the gesture. Check undo, save and reopen. Keep the actual school timetable unchanged.

## Colleague requests and employment limits · 2 January 2027 SGT

1. With synthetic linked teachers, [report an absence](tests/roster-arrangements.test.mjs) over two periods. A teacher at an employment limit can still appear for a class combination. Withhold new cover that would add to their hours. Ordinary volunteers with authorised periods can have blank or zero R.
2. [Ask for a whole lesson](tests/roster-exchange.test.mjs) when only one of two periods fits. Check that the recipient is unavailable. Restore enough capacity and replace automatic duties on those same two periods. Count the replacement once.
3. Add a later duty, change the published limit or withhold another day. Refresh before accepting. Check that the pending reservation and any queued request for invalid cover no longer apply. Only use a simulated sender. No weekly totals may reach another teacher.
4. Ask a different colleague for the same lesson while the original request is expired. Restore the old limit. Only the second request can reserve the lesson, deliver its notice or become accepted. Recheck with a historical copy whose earlier status is still pending.

## Plan staff from the original editor · 2 January 2027 SGT

1. In a synthetic school, [choose a published teacher](tests/roster-stapler.spec.js) before local edits. Opening the review must leave the version unchanged. Save a staff revision, then verify the planner reopens with the linked teacher.
2. Open a saved guest lesson and a second card in the Pit. Check the reminder before Confirm. Select both teachers in Plan staff. Verify the alias, placed lesson and parked card survive linking. Recheck the original working day.
3. [Use the built Worker](tests/roster-stapler-worker.spec.js) to add a local guest and place a lesson. Save without confirmation. Verify the reminder before Apply. Reopen in a new session. Repeat sponsorship, loss of access, changed published edition and the phone picker.

## Read only archive access · 2 January 2027 SGT

1. [My Relief Duties](tests/roster-personal-history.spec.js) shows the earlier history route even before opening V2 publication history. Verify the fixed official archive URL, new tab and no referrer. Check that opening the V2 page itself makes no archive request.
2. Check [Statistics](tests/roster-stats.spec.js) across a range with missing V2 dates and [My calculations](tests/roster-transparency.spec.js) on a phone. Each opens the same archive with guidance for the appropriate view. Never forward staff, date, session or booking data in the URL. Record authenticated archive coverage separately.

## Review Apply R · 2 January 2027 SGT

1. Check the date, latest published Deploy name and edition, Roster revision and settings source in Relief calculations and Apply R. This is the latest published source. Do not assume it was effective on a historical date.
2. [Run the synthetic phone case](tests/roster-transparency.spec.js). Confirm the difference between zero R and unknown R. Verify 96 matches by staff ID. Cancel, reopen and apply in the fixture. Confirm existing Staff records and ad hoc activations remain intact.
3. Republish Deploy under the same name between review and confirmation. Check for refusal and no change in the dated staff table. Repeat with another Roster revision. Refresh before a new review. Verify [the exported formula](tests/roster-quota.test.mjs) for a timetable window of 70 and weekly budget 84 with workload 24 returns 50 R.

## Undo in original STAPLER · 2 January 2027 SGT

1. Use [the original planner scenarios](tests/roster-stapler.spec.js) with a synthetic school. Save a first revision. Add a published teacher as a local guest. Undo, redo and undo. Check both grids, tab recovery, Confirm and the published link option. The saved version should still be 1.
2. Move a lesson and return through Plan management. Open the local draft. Add and undo a guest. The lesson stays moved. Confirm and published linking still require a save. Reopen to check the pending lesson.
3. Start a plan with no saved revision. Undo a move while the editing lock renews. The original lesson should be back. Saving the first revision is still available. Confirm stays unavailable.
4. In Plan management edit a subject and undo. Move the lesson twice in the original planner. Return to management. Check that the old Redo is gone and one Undo returns to the original period. Repeat after an unsaved subject edit. The first Undo should keep that subject and the second should restore the original.

## Offline relief eligibility · 2 January 2027 SGT

1. Use [the synthetic allocation cases](tests/roster-offline-day.test.mjs). Report one absent teacher. Give two colleagues a positive R and a free period. Exclude one via Contacts and mark the other inactive. Auto must leave the lesson uncovered online, after download and after reopening JSON.
2. Allow one eligible daily teacher for that period only. Check the same teacher is selected in both versions. The earlier copy must still show both restrictions. Check no account identifiers or other dates appear.
3. Run [the browser download scenario](tests/suite-stapler.test.mjs). Check the Staff exclusion list after opening the HTML and again after restoring the local JSON. The blank tool must contain no staff or restrictions.

## Absence checks during Undo · 2 January 2027 SGT

1. Run the [delayed response scenario](tests/roster-stapler.spec.js). Hold the P2 reply, move a teaching card and check again with a P4 report. Return the P2 reply. Undo and Redo must retain only P4. No save, confirmation or application should occur.
2. Return to Plan management and verify P4. Check a P5 report and return to the grids. Only P5 should be marked. Fail the next check. Neither view should mark the period until a successful retry.
3. Use [the overlay cases](tests/stapler-absences.spec.js) to check the editing lock, reported periods, denied access, recovery JSON, pending requests and placement warnings.

## JSON review for reset periods and relief · 2 January 2027 SGT

1. Use the [import cases](tests/stapler-interchange.spec.js). Keep 4A recess at P6 and change its default from P5 to P7. Check the visible comparison and the incoming lesson. Repeat from Card Pit. Cancel without changing the draft.
2. Renumber a linked cover and displaced Art card. Check no change is reported. Remove the link alone. Verify the preview identifies the teachers, period, both cards and the effect on Card Pit. Replacement requires consent.
3. Link P4 cover to the original P1 lesson. Check the incoming link and both periods. No internal identifiers or private comments should appear.

## V2 offline files with shared forms · 2 January 2027 Singapore

1. Use the [offline snapshot checks](tests/stapler-interchange.test.mjs) with both forms recorded in the file and dated plan. Keep 4A and 5B and the full group name on one lesson. Converting P1 changes one teacher for that period only. Keep the P2 teacher.
2. Try missing, repeated, custom, conflicting and mixed separator classes. Check that the file cannot replace the draft. A lesson label alone cannot supply the class list.
3. Use [the original editor](tests/roster-stapler.spec.js). After a blocked import choose the complete file, review it, replace locally and move the card on 5B. Check 4A follows it. Undo and redo, save once, then check that the original day has not changed.

## Linked relief, group recovery and individual recess · 2 January 2027 Singapore

Use the [original editor fixtures](tests/roster-stapler.spec.js) on a synthetic date. Check the saved plan and original working day separately.

1. Try to suspend the covering teacher at P0 from both Plan management and the original editor. Each must require **Review existing relief**. Cancel, choose a third teacher, then save. The displaced Art lesson must return once to the first cover teacher. The Math lesson must retain its original teacher link. The working day must remain unchanged.
2. Suspend Blue for two classes while Red continues. Check the warning before Classic export. Download V2 recovery, undo and import. Cancel the first replacement and confirm the second. Blue should display in both rows with one Math card in the Pit. Red must remain in place. Undo and redo the replacement before saving.
3. Park an individual break for Dance. Drag it from the Pit to P3 over the lesson shared with 4A. Cancel the review with Escape. Both classes must keep the lesson and the break must stay in the Pit. Repeat and confirm. Check that a single lesson card reaches the Pit and Undo restores both classes.

## Shared reports through personal duties · 2 January 2027 Singapore

Use [the Suite and browser fixture](tests/roster-review.spec.js) only. Keep publication quiet. The real school baseline and staff records stay unchanged.

1. Submit one report covering two teachers for adjacent shared lessons. Use distinct teacher notes and lesson instructions. Propose one colleague for P2 and another for P3.
2. Confirm in reverse order. Check the first confirmation creates no actionable shared demand. Send each reviewed proposal and accept each from the correct account.
3. Publish quietly. Each colleague sees only the assigned period with both classes, the venue, hours and both lesson instructions. The private teacher notes must stay out of both responses.
4. Acknowledge each duty. Change only the P3 end and publish again. Replaying an earlier reply must fail. P2 keeps its receipt. P3 sees both times and acknowledges the new publication.

## Cover request deadline · 2 January 2027 Singapore

1. Use [synthetic offers](tests/roster-exchange.test.mjs) with a P2 start of 08:05 Singapore. Check the room, hours and 2 R for P2 and P3. Check an earlier saved deadline and a request with no saved deadline.
2. Open [My Relief Duties and Lesson cover](tests/roster-personal-duties.spec.js). Read the deadline and weekly R impact before accepting. Cancel. Enter a private reason in Decline and leave it open until the first bell.
3. Check the deadline both with the page open and when the tab regains focus. Keep the draft text, block submission and remove Accept, Decline and Withdraw. Update the reply count once. The service must also reject the late reply.

## Report Absence with overlapping teachers · 2 January 2027 Singapore

1. In [the shared review fixture](tests/roster-review.spec.js), select two teachers for two dates and two periods. Leave one as a typed address. An existing report overlaps one period on one date.
2. Open **Review remaining teachers**. Check the removed and remaining teachers, the full date span and the warning that exclusion applies to every selected date. Cancel and check that the selection is unchanged.
3. Keep the remaining teacher. Review periods again. Cancel the two day save. Check for zero requests. Confirm the next save and check one request, two new records and the original report unchanged.
4. Use [the conflict list](tests/roster-daily-assignments.spec.js) to verify an intervening revision blocks the selection change. When everyone conflicts, no exclusion action appears. View and edit still require a separate selection.

## No relief instructions on a published duty · 2 January 2027 Singapore

1. In [the phone fixture](tests/roster-review.spec.js), enter a general note, choose **No relief instructions** and accept the prompt. Submit, confirm the reported period, assign a colleague and publish quietly. Check the colleague's table and acknowledgement. Both show **Instructions not applicable.** Neither includes the draft.
2. In [the shared lesson fixture](tests/roster-arrangements.test.mjs), confirm the reports in reverse order. Test zero, one and both teachers choosing this option. Only the last case shows the label. Keep school directions visible, and prefer an actual lesson note when one is added.
3. Release the first period. Check that only the second period remains. Do not infer the choice from a blank note, a previous publication or an older record without evidence.

## Original STAPLER keyboard exit · 2 January 2027 Singapore

1. Open the [original editor fixture](tests/roster-stapler.spec.js). Edit the first lesson and press Escape. The card dialog closes. Select the lesson, then press Escape. Only the selection clears.
2. Move the lesson from P0 to P2. Delay the scheduled lock renewal. Press Escape to clear the moved card selection even after the grid redraw. Press Escape again. The editor should ask you to wait. Repeat with **Plan management**.
3. Complete the renewal. Return to Plan management when prompted. Reopen the editor. The lesson remains at P2 with no save, confirmation or application.

### Dated rows and Classic parity · SRC 291 and 292

1. Run [four Classic dates](tests/stapler-classic-dated.test.mjs). Verify explicit name resolution, blank periods, unrelated staff, two periods of duty, a custom venue and the starting comparison.
2. Run [V2 row checks](tests/stapler-dated-rows.test.mjs). Reject missing labels, duplicate assignments, partial teams, unknown fields, wrong dates and recess conflicts before changing the local draft. Verify all three replacement scopes.
3. Use [the browser case](tests/roster-stapler.spec.js) to check correction of names and classes, fresh consent, Undo, Redo, independent preview, a single saved version, original grids and planning notes. No school records in fixtures.
4. Check [server isolation](tests/roster-stapler.test.mjs) and [tab recovery](tests/stapler-tab.test.mjs). No planning instructions in the working day or staff messages. The roster remains unchanged by a draft save.
5. Follow [the dated worksheet guide](ROSTER-WORKFLOWS.md#dated-changes-from-a-worksheet). Verify Classic source rows and exception counts before comparing V2. Confirming, applying and publishing are outside this task.

## Original editor rendering at school size

1. Run `npm run assets` followed by `STAPLER_BENCHMARK=5 npx playwright test tests/roster-stapler.spec.js -g 'Original STAPLER keeps 100 teachers'` with Singapore time. Compare the same Chromium environment and viewport. Record synchronous script, cumulative time through layout and the next frame callback in milliseconds. The next callback does not measure physical display latency.
2. Check 480 lessons, 100 teachers, 40 classes and five shared recesses. Move P0 to P9 in either view. Undo, Redo and Undo again. Both views must show one selection and the expected grey original. Existing grid cells must remain connected. Recess movement must still refresh the full cohort.
3. Use Enter and Space to move a lesson while local storage is full. Focus must reach the moved lesson. Verify the recovery warning, reentry, both differences and the original card. Check drag to Card Pit, return by click and save on synthetic records.

## Dated teachers and instruction review

1. Try a source name that differs from an existing exact name only by a role. An explicit blank listed under the exact name reserves it. The other teacher must remain unresolved unless a different verified match is selected. An empty represented list or empty replacement file must fail.
2. Move an instructed duty in the original editor. Return to Plan management. Review the old teacher, period, room and text. Keep as notes, Undo, Redo, preview and save a synthetic draft. Reopen and verify that the new slot has no inherited instructions.
3. Link a guest to a published teacher in a synthetic plan. Preserve the old label and instructions in previous notes, including for a shared duty. Verify the same card IDs and the earlier revision. An unrelated partial import must retain the changed duty text as a note and must reject a new mismatched instruction.
4. Reconcile four dates. Verify omitted rows, explicit blanks, classless duties, groups, custom venues and instructions. Compare the initial timetable and working day before and after. No confirmation or application during entry.

## Excel as the complete timetable · SRC 294

1. Use the [full day procedure](ROSTER-WORKFLOWS.md#when-excel-governs-the-day) on an isolated date. An exact or manual match must identify only one teacher. Check each source and destination, all omitted teachers, starting lesson counts, room labels, directions and the count of teacher periods moving to the Pit.
2. Reject partial data in the full day selector. Keep the existing relief check. Reject overlapping class recess including a P4A alias of 4A, an unverified change of break duration and a move of an already parked break. A parked recess does not occupy a period.
3. Change the import action after consent. Verify that a second review is required. Check Undo and Redo, preview and save one unconfirmed draft. Reopen both original grids, the grey comparison and Card Pit. Compare the current roster and upload before and after. Repeat the same source in another order and check that no Pit duplicates appear.
4. At 1280 by 720 keep the last Undo receipt, status, comparison control and Card Pit on screen. Open Cell differences to see the full explanation. Keep the original height and focus assertions.

## Write and search planning instructions

1. Without importing a file, write one date note and one P2 instruction for a shared P1 and P2 lesson. Check that both teachers are named and only P2 receives the new instruction. Undo, redo, preview, save and reopen.
2. Revise the instruction by searching for its original text. Check the same reference, periods and teachers after reopening. Search by teacher and venue in the original grids. Clearing the search must restore all notes.
3. On an imported instruction covering two periods, check that editing shows both periods and preserves the original reference. Undo must recover the old text. If a duty changes, keep the instruction separate before writing new ones. No working day change or confirmation.

## Placing a parked team member

1. Start with two teachers sharing three periods. Import a complete replacement using Replace all and park prior lessons. Check all six originals in the Card Pit and the dated comparison.
2. Place one original with a third teacher at another period. Save a draft and reopen. Check the source teacher and period on the moved card and on all five remaining cards. Repeat until all six are on the grid. Check both views and the unchanged baseline.
3. Change the source date, teacher, period, class, venue or subject of a parked split in a synthetic fixture. Verify no original link is inferred from an altered or unverified split. An unmatched comparison remains visible.

## Several parked placements before saving

1. Park one three period lesson with two teachers. Place two periods for one person at P8 and P9 before the first save. Repeat for both teachers as a team and in reverse period order.
2. Reopen and verify all six original links. Compare each original period with its actual destination. A simultaneous teaching team stays together. A missing anchor, conflicting split or mismatched member must not create a transfer by row order.

## Absences across selected dates

1. Open Absences by Date from home on a school with 187 dates. Choose two dates. Verify the range review returns both authorised days and the same assignments as the annual editor. The full editor opens only when requested.
2. Select an officer on duty for the first day only. Review each endpoint and one outside the range. No second private draft, hidden publication or private hours should be available to that officer.
3. In a synthetic plan interrupt the response after a second day confirmation. Verify a single save, an original decision check, recovery of both dates and no change to the first day. Narrow the range and verify late responses cannot replace the active view.
4. Confirm a private update for a selected date appears while an unselected date does not. On a duty change reread the scoped projection. Verify the range itself cannot be posted as a full timetable.

## Check teacher and class appearances separately

1. Review one classless duty, one group with no verified class and a lesson shared by two teachers across two classes. Check Active lessons in the review and after reopening. Expand each exception list. A two period team lesson contributes four teacher cards and eight class appearances.
2. Confirm the Card Pit, suspended lessons, grey originals and recess are excluded. Preserve explicitly registered class names containing a slash. A group name containing a comma does not create class membership.

## Editing a team after reopening

1. Park a shared two period lesson. Place P1 and P2 for both teachers at P8 and P9. Save once, reopen and return the first teacher's P8 card to P2. Save and reopen. Its source remains P1. The P9 source is P2. Both teammates retain their original cells.
2. Repeat with the other teacher. Try a new destination, reversed saved row order and a third period still parked. Check the same original links in both views.
3. In a fresh copy change only one venue after the first save. After reopening the changed duty cannot claim unchanged content. The three other links and all four original comparison cells survive.

## Private notes recovery

1. Save one day note and one multilingual instruction for two teachers across two periods. Download the timetable and private notes separately. Only the private file should contain those texts and the relevant dated planning aliases.
2. Change the notes. Check the review of both copies. Select a file for another date and verify the previous consent clears. Reject a renamed or relinked guest, unknown teacher, duplicate reference, changed bell or changed duty. Do not attach private instructions to linked relief.
3. Restore a compatible copy locally. Undo, redo, save and reopen. Check both teachers and all four covered periods. The timetable, Pit, working day, confirmation and uploaded source must stay unchanged.

## Reconciling worksheet instructions and period counts

1. Review a synthetic date with two teachers sharing two classes in two periods. Add a classless duty for one period and an unverified group for two. Check seven teacher periods, three without classes, four shared and four extra appearances. Class POV has eight.
2. Add an instruction spanning a team duty. Check the number of teachers times the number of periods. Change a duty. Verify instruction coverage excludes that instruction and the review warning remains visible.
3. Reopen Planning notes, search by text and clear the search. Verify all entries are present before and after a save.

## Instructions after a second visit

1. Save a draft with one instruction on P0. Reopen the planner. Move that lesson to P3. Save to online must require review before creating a revision.
2. Return to Plan management, review changed instructions and retain the original note. Verify the next saved draft shows P3 on both grids and the original P0 reference separately in Planning notes.
3. Rename or delete a custom class with an attached instruction. Check the warning, original text in Planning notes and separate historical preview. Renaming another class must leave unaffected instructions attached.

### STAPLER booking review

Using synthetic records, move a lesson into a booked room. Verify the saved draft count as the dated manager without acquiring the lease. Verify no booking details in the response and no booking change at Confirm. Reject missing, stale, wrong date and wrong version cancellation reviews. Check rollback across the lease, timetable, bookings and publication. Test an acknowledged cancellation and a date with no conflicts on a phone. Keep unrelated room and other date records intact.

### Deterministic automatic cover

Reverse lesson order on two competing P2 lessons. Check the same teacher and class remain paired. Then give A availability P1 and P2, B availability P2 and P3, C availability P1 only and each R of one. Expect C, A and B in period order. Reserve C, protect an assignment or interrupt the search before an exchange completes. The engine must leave affected decisions intact. Test a FORM pair followed by an independent singleton and a later layer where moving that singleton would split an anchored block. Review intermediate moves together in the log. Never use school data to force these cases.

### Duty summary changes

Use a synthetic Monday with different Sunday and Monday officers and a recording transport. Verify no early dispatch and one Monday officer submission at 16:00. At the next three checks leave duties unchanged, substitute a peer, then make a manual change with equal totals. Expect zero, one and one. Check a return to an earlier plan, receiver substitution, private note changes, ambiguous numbers, withdrawal, clock boundaries, uncertain outcomes and changed queued items before dispatch. Check a single final allocation at 06:29 and the separate outcome at 06:30. Never send school notices for rehearsal.

### Colleague cover and delivery uncertainty

Use [synthetic peer notices](tests/roster-peer-notices.test.mjs) with the recording provider. Request P1 through P3, accept and release. Cancel P2 only. Verify the notice names P2 as cancelled and P1 and P3 as still assigned. Compare queued, silent, accepted and interrupted delivery, including a manual submission. Verify a later release cannot duplicate an accepted notice or bypass an uncertain result. Check a separate date remains unaffected. Confirm no private reason appears in the request and no hidden or unreleased cancellation reaches the provider.

### Daily allocation history

Use [synthetic allocation history](tests/roster-allocation-log.test.mjs) and [personal duty checks](tests/roster-personal-duties.spec.js). Save an automatic choice, reassign one period with a second officer, then publish with a third account. Change the directory, run Fill gaps and publish again. Confirm stable prior bytes, original actor, verified time and recorded limits. Check the hidden draft, personal notes and names of rejected candidates stay out of the file. A cancellation changes the release header without replacing the decision on retained periods. Review the private trail separately.

Check a January and February date and the previous December. Files must sort by roster date. Repeat the download. Verify identical bytes with a repeated publication and an explicit failure for contradictory content. In both personal layouts open Why this duty? and close without acknowledgement. Verify the actual browser filename, contents and hidden publication boundary in [the transparency checks](tests/roster-transparency.spec.js). Synthetic downloads do not establish school Drive permissions or delivery.

### Shared Drive daily history

Run [daily upload tests](tests/roster-daily-drive.test.mjs) against the in memory Roster and simulated provider. Interleave two administrator tabs and a second publication. Lose both create and update responses. Expect one create, one extension, one file identifier and two verified publication receipts. A changed file, missing validator, wrong reader group or public permission must stop an update. A provider refusal and a lost response need separate tests. Confirm the independent report and private backup checks.

Before enabling this path, verify membership, folder and file access and conditional replacement with a fictional file in an isolated Shared Drive. Verify the provider returns a strong tag and refuses a stale update. No successful synthetic check establishes live Drive support or permission. Leave the group unset until these checks pass.
### Dated relief window · SRC 315 and 317

1. Compare a timetable through P16 and one through P18. Check the general window and employment lists. Save a later setting and change another rule on the shorter timetable. Verify the later setting survives.
2. Exercise P0, P12 and P13. Allow P13, assign it and close that period again. Confirm the commitment stays protected and blocks an unreviewed release. Clearing it must restore the regular lesson without generating a new duty.
3. Test a blank selection, an activated daily ad hoc teacher, a shifted bell, configured wildcard exclusions and a consecutive break. Check common meeting periods independently.

### Actual timetable and regular staff · SRC 316

1. Open a real dated source with two regular teachers. Verify a P2 gap remains eligible when an old Staff row lists only P7 or marks no periods. A missing link, absence, teaching, reservation, zero R or active exclusion must block automatic cover.
2. Test all weekdays for a four fifths teacher. At a consecutive cap of six, five lessons and one duty fit. A seventh period fails. Respect the configured break patterns. Move P12 past 13:30 in a fixture and confirm SRE and FAJT are ineligible.
3. Check the regular Staff form and workbook omit period overrides. Change R and compare earlier fields. Replaying an obsolete form must fail without changing the roster. Verify a separate daily ad hoc activation remains date and period specific.

### Evening date boundary

Use a recording provider with only Monday saved. Simulate Friday and Saturday at 16:00, then Sunday at 15:59, 16:00 and 16:30 Singapore time. Expect the first audience only at Sunday 16:00. Test a six officer lineup with no absence and no administrator on duty. No extra recipient, release, unchanged repeat or expired queue submission is allowed. Add a verified exception day and separate unverified, closed, suspended and empty dates. Use a new slot receipt for each case. The final 06:29 allocation and 06:30 outcome remain separate checks.
## Repeated absence reports

The [comparison matrix](ROSTER-RECONCILIATION.md) records the Classic sources and the earlier V2 behaviour. The candidate uses an additive report unless the reporter explicitly edits or cancels a named record.

1. Run [the transaction checks](tests/roster-reconciliation.test.mjs) against synthetic school data. Check the exact teacher, dates and periods in the before and after rows. Change the teacher account, confirmation and applied lessons between requests. Check both inline and indexed calendars.
2. Run [the browser journeys](tests/roster-reconciliation.spec.js). Save P1 and P2, then P5 and P6. Bridge with P2 through P5. Only P3 and P4 become newly unavailable. Lose the first reply. Check one save receipt. Cancel the third report. P1, P2, P5 and P6 remain, including the original note.
3. Review a covered subset and exit without a write. Save a competing report from a second user before accepting the preview. Check the stale result and retained reports. No allocation, notice or publication follows from the preview itself.
4. Check approved and published cover, peer decisions, manual allocations, clock changes, school account changes and distinct period statistics separately. Live UAT requires an authorised test record. Do not submit a genuine staff absence to test this change.
## Ordinary staff before Daily Notify

[Service tests](tests/roster-staff-baseline.test.mjs) and [phone tests](tests/roster-staff-baseline.spec.js) use a synthetic 4 January 2027 start. Check the read as an ordinary staff member with no duty role. The valid saved lessons must appear in Check availability and Timetable for 4 and 5 January. Verify both weeks by teacher, class and TG. No unpublished absence, assignment, contact detail, planner ID or working period belongs in the staff grid.

Check that Apply supersedes only its own date, while later edits remain private. Compare the regular pattern against the changed day. An unverified date must give a clear unavailable state. A broken applied snapshot must never present an older baseline as current. Check the personal view separately from a published duty. Keep bulk source data and unselected cycle slots restricted. Repeat on an authenticated phone once the tested version serves.
## Peer reservations · SRC 345 and 346

1. In a disposable fixture request three periods at 05:59 Singapore time. Confirm the colleague and all three lessons are reserved in both automatic modes. Check the orange editor lock and the peer reservation separately. Check no assignment, charge or staff meeting signal is created.
2. Keep Duties, Lesson cover and the two officer views open across 06:00. The hold disappears at the boundary. Reply controls stay until the first bell. Repeat with a 05:45 cutoff and with an earlier bell. Verify earlier offers do not regain a hold if settings change.
3. Run scheduled fill at 05:45, 06:00, 06:15 and 06:29 independently. Test both arrival orders of acceptance and assignment, withdrawal, decline, reloading and a closed date. Keep the winning assignment and the original request record. Reject a stale response atomically.
4. Check a newly requested late offer creates no hold. Confirm the recipient can accept an unfilled eligible duty with zero R and sees the cost. Run both automatic modes again and inspect the signed balance and protected assignment. Use fake providers only.
### Verify plan scope

Use synthetic accounts and the real approval controls. Exercise a request before creation and after creation. Confirm that another planner starting a different draft retires pending and approved requests. Preserve the original approval actor and time after expiry. Check the dated list, history, comparison, earlier revision preview, restore and local recovery after reset. Removing and reinstating an administrator must not restore a grant or lease. Repeat with independent dated authority. A request with no matching start revision needs fresh approval. Verify the same restrictions in Classic and plan management.
### Sponsored operational activation

Use an ordinary approved planner and a separate officer. Have each apply a teacher confirmation in separate synthetic runs. Verify the actual actor, exact request, date, version, confirmation and application records. Check the timetable with a third reader. Leave publication empty. Reject another date, an older approval lacking Apply, missing or replaced editing token, stale review, expired grant, conflicting placement, excess command fields and a combined full save. Verify no private attendance markers, workload or booking remarks. Interrupt the final receipt and prove the plan, lease, booking, activation history and Roster roll back together before retrying once.
### Verify an independent date

1. Start from a synthetic 4A timetable with an empty 4B form, a P6 default and a P1 absence. Save the plan with a new venue. Change the baseline label, quota, empty class and recess time. Remove the baseline lesson. Check the reopened plan, application preview and applied timetable. Preserve the original label, venue edit, forms and P6 timing alongside the new quota and the P1 relief demand.
2. Move the absent teacher to another period or change the subject. Check the warning and Undo. Repeat with a copy from a different date. Confirm that Apply rejects new commitments without changing stored duties.
3. Check a plan with no original defaults, a snapshot from before class records, and a second independent date. Reject damaged class records and attempts to replace them in later revisions during recovery.
### Verify relief on a revised timetable

1. Prepare four periods with manual cover, a deliberate blank, No relief and an automatic assignment. Change the room. Check the original receipt and selection history, hold, reason and teacher charges.
2. Give the covering teacher a simultaneous lesson. Check only that duty reopens. Remove the clash and run Fill gaps. Confirm the deliberate blank remains. Suspend the original class and verify its relief demand disappears.
3. Repeat with a reported absence, a combined lesson worth zero R and a second editor holding a cell. Verify an affected edit blocks Apply only until released. Test a stale preview, failed audit and retry. Check one resulting audit and no relief release.
### Verify peer consent across Apply

1. Accept P2 through P4. Give the provider a lesson in P3 and Apply. Verify P2 and P4 only in both accounts. Change another period, then return the cards to their original places. Retired periods must stay retired. Ensure Fill gaps uses only vacancies and the next publication attributes each actual provider.
2. Move the room for an accepted duty. Check the receipt, lesson instructions and both school accounts. Repeat at zero R and after a changed recipient login.
3. Keep a pending request across an unrelated revision. Verify its deadline. For a conflicting revision expire the whole offer and reject a stale acceptance. Remove a lesson and restore it. Do not restore previous agreements or instructions.
### Check the release boundary

1. Release automatic and peer cover with fake providers. Test a visible release and a hidden release. Reapply before school. Confirm the previous snapshot, visibility and charges remain unchanged until another Daily Notify.
2. Review at 7:59 am and Apply at 8:00 am for P2. Reject a changed room or newly occupied slot. Verify an edit to a later period still works. Check the earlier issued and applied clocks after a bell change.
3. Report a later absence for a teacher with a started duty. Verify the original assignment and published charge survive an unrelated edit. Check the warning in the duty officer view and its absence from the sponsor view.
### STAPLER split continuity

Split a continuous lesson into separate cards. Keep one original card and change a future room. Check the correct room and instructions in each period, one original agreement, unchanged R, and no duplicate decisions. Repeat from the first imported timetable, after another Apply and after recovery. Test a missing period, a replaced team, an unrelated card with a similar name and a supplied origin map. None grants new consent. A damaged period reference, parent or version must fail recovery.
### Retry and duty changes

Use a simulated rejection followed by an Admin retry. Replay the retry and verify one job. Check that a read receipt reaches Daily Notify. Repeat with a timeout and change the bells. Confirm that manual and automatic sends stay held and that the original rejection and retry remain visible in history. Verify the previous and current masks on an eligible send after a number change. Restore a rehearsal snapshot with and without the retry table.
### Requests after partial coverage

Confirm P2 and P3 without optional instructions. Ask for both. After the reservation ends, assign P2. Check that the old request expires, P3 alone is offered and Return to auto does not revive the first request. Repeat when P2 has started, is held blank or needs no relief. Reopen P2 before and after sending a P3 offer. Reject stale requests and keep a pending or accepted P3 independent. Verify one R for P3 and no change to instructions on the original lesson. Check both direct and proposal requests, indexed and original storage and the scheduled morning fill.
### Daily log and visibility

Use isolated files. Check that an explicit exemption and an officer held period do not appear as open. Append after a legacy publication and compare its complete byte prefix. Inspect the separate private filename. Hide the date after reservation before write authority, for first create and append. Expect no new provider call. Restore visibility and verify one write per version. Simulate a lost reply after authorisation, verify existing bytes and retain the original file ID. A write already authorised may complete. Do not claim live provider qualification from this test.
### Contacts support in STAPLER

Run the dated staff cases in `tests/stapler-staff.test.mjs` and the two original editor Contacts scenarios in `tests/roster-stapler.spec.js`. Choose an active directory contact and separately convert a saved guest. Check that the conversion preserves the dated alias, Card Pit and cards. Test an inactive contact, MK in a second role, a teaching group, stale directory, shared mobile, missing manager review and reapplication after inactivation. Only an explicitly reviewed active link can enter the dated roster for classless duties. Confirm no baseline, R, relief eligibility, automatic messaging or privilege change.
### Inactive teacher creation

Use a synthetic mobile only. In the original editor, check an exact name, a similar name, the distinct person confirmation and a lost server reply. Retry the same request. Verify one inactive Contacts record, one receipt, one draft revision and no mobile in the plan or history. Check rejection of duplicate normalized mobiles, MK, stale source, lost lease and plan conflicts. Keep Add guest teacher local. Recheck existing Contacts admin creation and the ad hoc picker.
### Subject family decisions

Run the subject and eligibility suites with synthetic classes. Match Classic on a broad language lesson, classless group, incompatible group, ambiguous label, removed family and explicit required exception. Check that a manual choice is still possible. Under limited capacity verify that Auto, Fill and the scheduler use the slot for the outstanding lesson. Check mixed shared duties after saving with the exempt colleague present and absent. Check the status, R charge, teacher and class exports. Include an excluded role and a typed name that collides with the private directory. No real assignments or publication.
### Review teaching group settings

Run the teaching group service suite and relief eligibility browser checks at 360 and 1280 pixels. Check family creation, code normalization, duplicate rejection, linked removal, search, exception counts, both inheritance selectors and reload. A different publication, including a reissue, must block a stale group update. A staff view must omit the school group catalogue. Verify that an unrelated absence edit retains the previous dated rules.
### Duty summary retry isolation

With the local transport only, simulate a rejected evening summary and a manual retry. In separate runs accept, reject and lose the retry reply. Check that unchanged counts with identical details produce no duplicate. Change peer cover and add another officer. The uncertain recipient stays held while the other officer receives exactly one summary. No production recipients.
### A duty update before its receipt

Run the two session Worker case in tests/roster-live.spec.js. Hold only the HTTP response to No relief needed after the Worker accepts it. Check that the other session sees the saved choice and the first receives the new count. Return to auto and candidate buttons must remain disabled until the receipt arrives. Then restore the duty, combine classes and verify the exact saved sequence and count.


## Duty SMC WhatsApp summary times

1. Use synthetic dates and a provider stub. Check an old installation, Restore and cancel, invalid times, duplicates, empty lists, sorted review, stale revision, wrong role, saved readback and independent allocation rules at phone and desktop widths.
2. Check the evening boundaries, year rollover, midnight, 06:29 and the separate 06:30 outcome. Require an operational teaching day and a current duty officer. Keep ordinary quiet hours and category gates. Expire custom checks by 30 minutes or the phase boundary.
3. Stage a later job before upgrade with an uncertain linked retry. It must stay unsent. Verify a settled earlier attempt permits a genuine correction. Remove a check and verify queued jobs and retries for it cannot send. No real recipients.
### Guest identity in STAPLER files

Use a planning teacher and a school teacher with the same name. Test a real Classic added row, native and compact V2 recovery, a Classic 4.3 weekday and a workbook. Include an alias, blank teacher, suspension, Pit card, ad hoc relief and original teacher on a covered card. Check that the guest stays out of the baseline, and that no school identifier is exported. Reject automatic matches to school staff and repeat the review after upload. Only a date manager with Roster administrator permission can resolve a collision. Confirm that Apply blocks a guest who appears only as the original teacher.
### Convert an existing guest when creating a Contact

With synthetic records only, create an inactive teacher for an existing guest with an exact name and with a changed suffix. Check that altering a field resets the identity review. Save, reopen and verify one dated row with the same cards and the original private instructions set aside. Test a denied planner, stale directory, lost reply, changed guest on retry and rollback after a failed revision. Check that Apply cannot use the inactive person or grant relief eligibility.
### Manage ad hoc relief and Contacts

1. Use synthetic Contacts, a duty officer, an unrelated officer, an administrator and two dates. Check the eligible picker includes active, deployed and inactive teachers, excluding restricted roles, ambiguous identities and duplicate mobile numbers.
2. Create an inactive teacher with a unique mobile. Test exact and similar names, stale source, employment exclusions, rollback, and identical replay after a lost reply. Check no school timetable, R, duties or delivery changed.
3. Reopen the dated picker. Add P2 only. Verify other periods, dates, hidden support roles and private delivery remain protected. An identity change between steps blocks stale activation. An older mismatched row stays held on its original date and the correct later name remains usable. Test the offline copy too.
## Simulation and STAPLER guest review

1. Test the source date as its real officer, another teacher and an Admin. Check that a simulated date confers no access. Change the dated source and directory separately. Replays must require a new copy.
2. Compare uploaded P2, applied P4 and saved P6. Check a missing grid, restricted weekly evidence, recess and an unrelated edit. Never return directory IDs, numbers, reports, publication records or raw run data.
3. Repeat an evening slot, cross midnight, run the final 06:29 draft and check 06:30 separately. Compare outcomes and R with the real scheduler in an isolated synthetic database. Verify only reads on the simulator route, including failures and resets.
4. Exercise desktop and phone layouts. Keep a comparison, cancel the absence and undo. No local or session storage, provider request, change to a saved day or new receipt.
5. Open Add teacher with a long list. Search results must not block Add new teacher. Review a Classic guest with an identical name explicitly. Confirm custom classes, suspension, Pit and saved reopen.
## Peer rehearsal and expired offers

Use synthetic linked requester, recipient and duty identities. Exercise an adjacent block and single requests. Validate holds before the configured cutoff, at the cutoff, after an earlier issued bell and after Auto fills the gap. Accept at zero R, repeat the action, run Auto and remove only the middle absence. Check signed R and retained periods separately. Check hidden weekly evidence with both operator roles. Change the simulated lineup, undo, reset and verify the saved lineup is unchanged.

After the cutoff, submit requests for two lessons to one colleague. Accept either first. A shared period, a confirmed absence or a verified weekly cap can close the other request. Check the stored decision immediately and after cancelling the first duty. Repeat with a separate period and enough weekly capacity. The other offer must stay available. Use the real scheduler with a later published duty to ensure an opening is projected only once.
## One peer period at a time

1. Ask for P2 and P3. Accept both at R zero. After the reservation deadline and before the bell, review only P2 on a replacement with R six. Expect the volunteer to move from negative two to negative one, the replacement from six to five and P3 to remain agreed. Escape, click outside and press Enter on the review description. Expect zero writes. Confirm once. Expect one draft receipt, no issue and no notice.
2. Verify the original consent, retained rows, published history and charge counts after Auto, cancellation of a later period, first publication and republication. Check both participants after midnight. Past duty access alone must not disclose another teacher’s agreement.
3. Refuse a changed account, missing agreement, changed lesson, stale revision, expired lock, absent or occupied candidate and a period already started. Reject ordinary Assign, Combine and Clear on agreed duties. Verify a failed receipt rolls back all changes. Replaying a completed operation returns the original receipt.
4. Exercise concurrent officer tabs. A peer change must refresh agreement history even when another lesson saves during the broadcast. Check the Class view and Assign Relief on phone and desktop. The isolated Worker fixture uses synthetic Contacts and rejects external dispatch.
## Rehearse manual cover with the virtual clock

1. Add an officer and request P2 and P3 from a volunteer at zero R. Accept after the hold deadline but before Auto or the first lesson. Review P2 as the officer. Replace P2 with a free teacher at R six. Expect the volunteer at negative one and the new teacher at five after the final check. Undo once and check the receipt sequence and balances.
2. Review again. Test a change of officer, a different lesson with the same screen position, an absence, a held request, a started period and an undo branch of the same length with different retained periods. Reject stale choices and preserve the prior view.
3. Clear a normal assignment, then waive it. Keep the explanation after an unrelated absence. Return to Auto and verify one new duty. Cancel and recreate the absence. Recheck the source, official lineup, messages and browser storage. None should change.
## Simulated release, receipts and acknowledgment

1. Release quietly after a peer accepts. Confirm the teacher sees the duties. Preview changed duties and then include missed notices. Only the latter should propose one notice. A second unchanged release must retain acknowledgments and avoid a duplicate.
2. Reject a mismatched preview, a removed officer, an unrelated teacher and an older release. Record read before a delayed sent receipt and check read remains. Verify that the teacher must still acknowledge. Replace one of two periods and compare the retained period, revised duty and fresh acknowledgment.
3. Retry a first rejection once. Refuse after expiry, after 15 minutes, after a replacement and on uncertainty. Keep a current cancellation through a quiet release. Exclude accounts without a verified link.
4. Compare a moved applied lesson against the starting timetable. Verify aligned periods on phone and desktop. Check Undo, reset, browser storage, school state, provider jobs and network destinations. The only posted action is a read of the isolated copy.
## Morning review and issued timetable

1. Preview Daily Notify with a suspended plan. Change a lesson outside relief and Apply again. Refuse the earlier preview. Repeat with a changed linked account and then a change to absence periods. Verify that a planning draft alone leaves the review intact.
2. Publish the P3 lesson and P4 cover together. Move the lesson to P9 and Apply again. Open the dated review from the teacher’s message and in the acknowledgment dialog. The release keeps P3 and P4 while the operational view shows P9.
3. Refuse the exact release view after hiding, a change of account, an unrelated login or a stale publication. An earlier message must identify a more recent release before the teacher acknowledges it.
## One reviewed morning notice

1. Test timetable only, cover only, both and neither. Include a release with no cover, a partial absence during one or both changed periods, a full absence, a shared mobile and a changed login. Compare recipient and period decisions with Classic. Inspect only masked numbers in the officer review.
2. Use synthetic storage and an inert provider. Verify silent Apply and quiet release, the Singapore date boundary, the default off category, future relief, duplicate prevention, uncertain submission, a quiet correction, a return to baseline and the cancellation of the last duty. Confirm an off timetable category preserves enabled relief.
3. Follow the generated link as the intended teacher on phone and desktop. Check both rows and the lesson details. A failed timetable read, stale publication or changed account must not create a receipt. One acknowledgment covers both parts and survives reload. An intervening Apply must not replace the notice timetable.
4. Review totals, teacher status and pending filters. A timetable with no relief must not be called cancelled. Confirm unchanged releases preserve receipts. On a restored copy verify that only a published suspended timetable with a recorded original may carry the change marker.
5. Publish with instructions marked unnecessary. Acknowledge a timetable, apply a different draft, then withdraw one period from another teacher. Check the issued lessons and previous acknowledgement remain. Remove the withdrawn duty from the instruction choices and retain all valid choices.
6. Rehearse recovery using the saved account links, visible publication history and bell times. Reject changed cells, incorrect assignment identities, unsupported prior acknowledgements, missing evidence and omissions belonging to another teacher. Provider submission still needs separate evidence.
