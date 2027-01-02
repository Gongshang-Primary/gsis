# Roster feature comparison

## Regular relief eligibility · SRC 316 supersedes SRC 314

Roster checks actual dated timetable gaps, active identities and current Deploy links for regular staff. It retains earlier Staff period fields as history. Those fields cannot approve or refuse a duty on an imported or applied date. The regular form and workbook omit them. Daily ad hoc staff retain explicit date and period activation. The four fifths workload reduction never establishes a weekday off.

Use the [SQLite tests](tests/roster-gap-authority.test.mjs), [shifted bell tests](tests/roster-shifted-bell.test.mjs) and [phone checks](tests/roster-transparency.spec.js). Verify automatic, scheduled and manual decisions, pending arrangements, five weekdays, Staff edits and publication. The [meeting checks](tests/roster-staff-baseline.spec.js) cover P0, P13 and P16 independently of R. Authenticated verification remains open.

## Meeting or lunch · Q226 and SRC 311 to 313

Classic's common period check is the default for all staff. V2 checks the dated timetable, absences, relief released through Daily Notify and dated ad hoc commitments. A draft, hidden release or pending request cannot change the result, even for a duty officer. It returns only period status by visible timetable alias. A blue gap requires confirmation. The separate duty view handles allocation rules. See [service checks](tests/roster-meeting.test.mjs) and [role checks](tests/roster-staff-baseline.spec.js). Live verification remains open.

## Applied day visibility · SRC 296 and 298

Apply stores an immutable dated view in the same transaction as the working timetable and venue checks. Every authorised Roster user can see that view immediately. Personal comparisons also require the verified account link from Apply. A subsequent draft or confirmation cannot replace the view. Daily Notify controls relief separately. Older dates without an applied snapshot retain their existing publication rules. No backfill or retroactive release.

## Evidence as of 2 January 2027 at 16:43 Singapore

The [release record](../docs/coordination/tasks/v2-release-evidence-462.md) covers [V2 release 217](https://github.com/Gongshang-Primary/gsis/pull/462). The historical baseline below describes older revisions. The original Roster remains official.

1. **Shared STAPLER** uses the original editor from `roster-update` with V2 access, locking, recovery and publication. The [workflow guide](ROSTER-WORKFLOWS.md) and [acceptance cases](ROSTER-ACCEPTANCE.md) cover the date list, SMC sponsorship, saved revisions, simultaneous grids, Card Pit, bulk edits, suspensions, recess, guests, JSON exchange and existing relief. Live tests used previews. All changes to plans were tested with synthetic records.
2. **My Relief Duties** keeps Singapore today above the usual baseline, including when the working date differs. Both school scale rehearsals moved one Form lesson from P0 to P9 and matched all 17 period pairs. The school account check saw the empty Saturday comparison. It did not verify a real published cover change.
3. **Report Absence** groups adjacent matching lessons. The review supports multiple teachers, period choices, optional instructions, colleague arrangements and an explicit choice to continue with unaffected teachers after an overlap. Synthetic checks followed shared lessons through approval, quiet publication and acknowledgement.
4. **Availability** opens with common meeting periods. The duty view uses Roster balances. Dot verified 96 matched staff on 4 January with 37 positive and 59 zero after Apply R. The new eligibility preview needs authenticated verification.
5. **Earlier history** opens the official Google archive in a separate tab on My relief history. Choose My Calculations or Statistics in that tab. The earlier archive does not accept a starting view. The link does not transfer figures to V2. Keep published, acknowledged and completed work separate. No historical migration or cutover was performed.

## Acceptance map · 2 January 2027 SGT

Use the [legacy inventory](ROSTER-WORKFLOWS.md) for the full sequence. The links below identify reproducible checks in V2. A passing fixture proves only the exercised path. Record the actual serving commit, account role, date, viewport and observed result separately in Dot 381A. Legacy Roster remains official.

| Workflow | Evidence to inspect | Limit or live check |
| --- | --- | --- |
| 1. Report Absence | [Teachers and periods](tests/roster-absence-periods.spec.js), [optional instructions](tests/roster-review.spec.js), [colleague arrangements](tests/roster-arrangements.spec.js) | Check adjacent matching lessons and gaps. Never submit a rehearsal as a school absence. |
| 2. Manage reported absences | [Edits and interrupted submissions](tests/roster-report-continuity.spec.js), [saved instructions](tests/roster-saved-instructions.spec.js) | Check retained work and the receipt separately. |
| 3. Assign Relief | [Day history](tests/roster-allocation.spec.js), [eligibility](tests/roster-relief-eligibility.spec.js) | Check manual choices after an automatic run. A draft remains private. |
| 4. Daily Notify | [Audience and visibility](tests/roster-ui.spec.js), [cancellations](tests/roster-cancellations.spec.js) | Separate publication, queue acceptance and delivery. Live delivery is unverified. |
| 5. Absences by Date | [Review](tests/roster-review.spec.js), [dated exports](tests/roster-daily-assignments.spec.js) | Compare the same date and publication status. |
| 6. Manage ad hoc relief | [Contact and period changes](tests/roster-adhoc.spec.js) | Check availability and the effect of shortening a duty. |
| 7. Shared STAPLER | [Date management, requests and grids](tests/roster-stapler.spec.js), [original editor](tests/roster-classic-bulk.spec.js), [local Worker](tests/roster-stapler-worker.spec.js), [offline files](tests/stapler-interchange.spec.js) | Dot uses Preview STAPLER or Preview upload. Open STAPLER can acquire the lock. Save, Confirm, Apply and publication are separate. |
| 8. WhatsApp Inbox | [Conversation and retry](tests/inbox-replies.spec.js) | Use synthetic recipients. An accepted request alone cannot prove delivery. |
| 9. Check Availability | [Timetable and absence checks](tests/roster-availability.spec.js) | A missing timetable cannot certify a free period. |
| 10. Timetable | [Odd and even weeks](tests/roster-weekly-grid.spec.js), [complete source](tests/roster-source-pattern.spec.js) | Inspect both weeks and the final period. Distinguish a dated change from the repeated pattern. |
| 11. Daily Updates | [Review and reports](tests/roster-daily-report.spec.js) | Check recipients without sending live mail. |
| 12. Statistics | [Weekly and annual calculations](tests/roster-stats.spec.js), [Classic comparisons](tests/roster-history.spec.js) | External historical totals still need reconciliation with approved records. |
| 13. Baseline Timetable | [Imports](tests/roster-import.spec.js), [catalogue and restore](tests/roster-catalogue.spec.js) | Inspect the existing upload without overwriting, activating or pruning it. |
| 14. My Relief Duties | [Today and usual baseline](tests/roster-personal-day.spec.js), [duty receipts](tests/roster-personal-duties.spec.js), [history](tests/roster-personal-history.spec.js) | Require a verified release and teacher link for a positive comparison. Earlier Google history stays separate. |
| 15. Learn about Auto Allocation | [Explanation and calculation](tests/roster-transparency.spec.js) | Distinguish the original decision from a later manual change. |
| 16. Recess Regression | [Dated settings](tests/roster-recess.spec.js), [STAPLER review](tests/stapler-recess-review.spec.js) | Compare the stored default, intended break and applied result. |
| 17. SMC Duty Roster | [Dated access](tests/roster-lineup.spec.js) | Verify the duty date and sponsor. A planning approval is scoped to the date. |
| 18. Custom Notifications | [Instruction rules](tests/roster-notices.spec.js) | Inspect the preview for class and group names that look alike. |
| 19. Manage Absence Type | [Periods and details](tests/roster-absence-periods.spec.js) | Confirm selection of active reasons and handling of older reports. |
| 20. System Config | [Settings](tests/suite-roster-settings.test.mjs), [rules](tests/roster-rules.test.mjs), [quota](tests/roster-quota.test.mjs) | Use current school choices. No policy change is implied by these tests. |
| 21. Opening balances | [Prior evidence and receipts](tests/roster-opening-receipts.spec.js) | Review matches before applying. A comparison is not an import. |
| 22. Prune records | [Storage counts](tests/roster-storage-breakdown.test.mjs), [recovery rehearsal](tests/roster-recovery.test.mjs) | V2 provides inspection and rehearsal. Destructive pruning remains outside the verified scope. Keep original records. |

## Historical review · 30 December 2026 · SRC 107, 108 and 109

Historical baseline. See the [31 December review](ROSTER-UI.md) for the latest work in PR 330, the V1 rules and the remaining acceptance tests.

The first priority is a staff member's ability to explain a published duty. Show the original allocation decision, the rule or constraint that mattered and any subsequent manual change. Record the accountable SMC officer and the time. Never infer an old decision from today's settings.

## Evidence and scope

The project lead checked the live V0.9.9y home screen on 30 December. It showed 22 functions. Learn about Auto Allocation included the detailed audit folder and a prompt for explaining the log. The first absence form attempt failed. No data was submitted. The comparison below uses the live labels and the source references. A menu item establishes an entry point only.

1. [V0.9.9y home and navigation](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/roster-update/public/roster.js) and [operations](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/roster-update/public/roster-operations-ui.js) define the 22 legacy home functions. See also [the operating guide](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/docs/v099/OPERATING_GUIDE.md).
2. [V1 service](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/v1/services/roster/service.mjs) defines read and write operations in lines 93 through 200. Its publication and allocation guards appear in allocationRun.
3. [V2 home](https://github.com/Gongshang-Primary/gsis/blob/51bef5fe360990c99b481b278e3ddcae76ed4813/v2/public/roster-home.js) and [V2 routing](https://github.com/Gongshang-Primary/gsis/blob/51bef5fe360990c99b481b278e3ddcae76ed4813/v2/public/suite-roster.js) are the comparison baseline before this work. The table records gaps at that revision. Later changes require separate tests.

## Comparison by task

| V0.9 workflow | V1 evidence | V2 baseline and follow up |
| --- | --- | --- |
| Report Absence, Manage my absences, Manage school-wide absences | saveAbsence, saveInstructions, deleteAbsences, absence clash review and receipt recovery | Calendar entries use an email and time window. Timetable absences use staff IDs and periods. SRC 108 adds period selection and atomic ranges to the first path. Verify which reports need relief before linking the two. |
| Manage Absence Type | saveTypes and type settings | No equivalent editor found in the V2 home. Review reason rules and reporting deadlines before enabling any automatic conversion. |
| Assign Relief | assign, combine, undo, returnAutomatic, setNoRelief, optimise | Planner supports manual assign and clear. Auto relief and Fill gaps are distinct. Verify combined lessons, deliberate no cover decisions, releasing protected choices and conflict review separately. |
| Learn about Auto Allocation | calculations, allocationLearning and allocation snapshots | Relief calculations are available. The baseline Allocation log requires duty access. Private run text and published school reports are separate. SRC 109 calls for a staff explanation and shared audit. |
| Daily Notify and Daily Updates | publish, notifyDaily, teacherDailyUpdate and sendDailyEmploymentReport | Publish, visibility and WhatsApp status exist. Compare the original daily absence and relief reports with the published relief table. Verify changes after a release stay private until the next release. |
| My Relief Duties | currentDuty, acknowledge, requestMutual and respondMutual | Duties, acknowledgement, Lesson cover and Requests are separate. Test that an exchange changes the right duty, invalidates stale acknowledgements and preserves unrelated duties. |
| SMC Duty Roster | setDutySMC and capability checks | Administrators and power users manage dated duty access. Check both the source and target dates when moving records. Staff access to a published explanation must confer no edit rights. |
| Manage Ad hoc relief | saveAdhoc, deleteAdhoc and external relief service | A dated contact picker and availability exist. Check identity continuity, removals after allocation and exclusion from ordinary staff claims. |
| Baseline Timetable, Timetable and Check Availability | baselineRead, baselineWrite, timetableBatch and capacityForecast | SRC 256 adds Saved timetables and Baseline upload. Keep saved names, dates and pruning separate from operational lessons. Activate today reviews reuse for an unused day. SRC 257 replaces clash menus with one radio group per teacher, week, weekday and period. SRC 258 uses a weekly teacher display for saved imports, previews and permitted timetable dates. V2 stores dated lessons and staff and exports teacher, class and group schedules. Verify effective baseline precedence, simultaneous availability and started periods before claiming equivalent coverage. |
| Stapler | create, import, confirm, publish, move and restore operations | Shared STAPLER lists authorised suspension dates. Download STAPLER offers separate offline tools. See [date navigation](#shared-stapler-date-navigation). |
| Recess Regression | saveRecessSettings, saveRecess and deleteRecess | No dedicated V2 home entry found. Test supervision demand separately from ordinary timetable cover before adopting a replacement. |
| WhatsApp Inbox and Custom Notifications | inboxList, inboxReply, saveCustomInstruction and deliveryReview | V2 has Inbox, settings, dispatch, testing and lesson instructions. Verify direction targeting and handling of uncertain outcomes before any resend. |
| Statistics and Opening balances | statistics, statisticsRPercent, statisticsCalendar, saveOpeningBalances and importRHistory | V2 has daily Workload, annual inputs and weekly R calculations. Reconcile opening balances, date ranges and cumulative totals before relying on annual fairness. |
| System Config | saveSystemConfig, layer settings and allocationVersion | V2 has policy and quota controls. The baseline scheduler runs a fill only draft at 06:29 Singapore time for configured school days. Confirm intended cadence and recovery separately. |
| Storage | prune, archiveItems and archiveColdOutput | V2 has Archive and separate storage for days, runs and publications. An archive view does not demonstrate safe pruning. Require a verified recovery copy before deletion. |

## Highest priority checks

1. **Explain a published duty.** Select a duty that changed after automatic allocation. Preserve the period, class, original result, decision factors, final result, officer and Singapore timestamp. A cleared assignment must remain visible as a change. Show missing evidence explicitly. Exclude contact details, absence reasons and private lesson notes.
2. **Verify school access.** Test a staff reader, a duty officer and an unauthorised account. Verify the intended Shared Drive destination and the saved content. Repeat an upload after a lost response without duplicating the same revision. Keep private drafts and withheld changes out of staff exports. Hiding a published date cannot recall an existing Drive copy.
3. **Check coverage continuity.** Test a period report, confirmation of timetable relief, a change after publication, attendance at a started period and a missing timetable. Never match people by similar names. A saved calendar entry alone must not create an assignment.
4. **Reconcile workload and availability.** Compare the same published day across duties, statistics and the next allocation. Verify excluded periods, manual choices, suspended days and duplicate run prevention.

## Source details for reviewers

| Question | Evidence |
| --- | --- |
| What did V0.9 record? | [RosterAuditExport.gs](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/backend/RosterAuditExport.gs) records actor, date, revision, before and after decisions, policy and historical evidence limits. A readable daily file is distinct from machine evidence. [Roster learning](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/roster-update/public/roster-learning.js) exposes the audit folder. |
| How did V1 keep decisions and exports traceable? | [Allocation snapshot](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/v1/services/roster/allocation-snapshot.mjs) captures run inputs. [Drive exports](https://github.com/Gongshang-Primary/gsis/blob/07b4ead55668459a49815794ae527255662134d5/v1/services/roster/exports.mjs) bind a publication to a file, folder and digest and provide reconciliation. |
| Where does V2 separate permissions? | At the V2 baseline, see server/suite-roster.mjs view and apply, server/roster-release.mjs, public/suite-roster.js sync, public/suite-drive.js checkFolder, public/suite-roster-policy.js run and server/suite-roster-scheduler.mjs runScheduledDraft. |

## Changes in this review

Report Absence uses P0 through P16 with school times. Nonconsecutive periods remain separate. Entries with older clock times remain editable. Confirm relief separately.

SRC 259 and 260 are in development and await verification. Compare the earlier form with teacher search, dates, relief choice, reason, period cards and review. A run of matching consecutive lessons shares one note. A gap, a different lesson or a different day starts a new run. Keep the general note separate. Own arrangements selects one available colleague per chosen period. Review, name filtering, availability refresh and Keep arrangements must leave the choices local until submission.

All staff can open Allocation log for visible publications. Each entry shows the saved selection evidence and any recorded manual changes. The server stamps the officer, revision and time. A missing reason is identified. Older reports cannot reconstruct missing evidence.

For the school archive, configure GOOGLE_PICKER_API_KEY and restrict ROSTER_STAFF_GROUP to a verified staff group with reader access. Confirm the group membership separately. Daily uploads remain off without the verified staff group. A school domain reader permission does not qualify. Use a dedicated Shared Drive folder. In Allocation log, connect Drive as a Roster administrator and choose the folder. The destination is fixed once saved. The connected administrator tab assembles a single dated text file of visible publications. Verify the same file identifier, checksum, permissions and saved prefix before extending the file. Test conditional replacement in an isolated folder before operational use. If the storage provider cannot supply a strong version tag, keep the previous file and the pending record. Check the file as a staff reader. No personal fallback or permission change occurs. Disconnect to stop uploads. Hiding a date or reverting the code cannot recall a shared copy. Preserve the audit tables and published records on rollback.

## Shared STAPLER date navigation

SRC 254 follows the date list in `roster-update/public/roster-stapler-ui.js`. Each row shows Date, Saved plan, Confirmation, Access and Editing. Sort by increasing date. Include independent plans at version zero and days with suspended lessons. Ordinary baseline lessons alone do not qualify. An administrator sees all plans. A duty officer sees assigned dates. A sponsored planner sees authorised dates until the end of each date in Singapore or loss of sponsor access. Show pending applicants only their own request status.

Open plan resumes a date. Add new suspension date opens the available starting options. Create blank standalone plan uses the available staff and asks for confirmation. Opening an existing date preserves its plan. Back to dates returns to the list. History can restore a saved version as a draft. Confirm plan, Apply to Roster and staff publication remain separate.

The date list does not reproduce every earlier control. Compare the old manager actions for renaming, moving, deleting and recovering deleted plans separately from draft version recovery. The earlier custom staff and period setup, card and mat editor and native file exchange also require separate review. Do not infer full parity from the date list.

SRC 255 renames the Roster Home tile to **Manage school-wide absences**. The destination and permissions stay the same.
