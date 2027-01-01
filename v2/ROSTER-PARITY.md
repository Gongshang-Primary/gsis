# Roster feature comparison

30 December 2026 · SRC 107, 108 and 109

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

For the school archive, configure GOOGLE_PICKER_API_KEY and restrict ROSTER_STAFF_GROUP to a verified staff group with reader access. Confirm the group membership separately. Without a group the check requires a school domain reader permission. Use a dedicated Shared Drive folder. In Allocation log, connect Drive as a Roster administrator and choose the folder. The destination is fixed once saved. The tab uploads pending visible reports while connected. Check the file as a staff reader. No personal fallback or permission change occurs. Disconnect to stop uploads. Hiding a date or reverting the code cannot recall a shared copy. Preserve the audit tables and published records on rollback.

## Shared STAPLER date navigation

SRC 254 follows the date list in `roster-update/public/roster-stapler-ui.js`. Each row shows Date, Saved plan, Confirmation, Access and Editing. Sort by increasing date. Include independent plans at version zero and days with suspended lessons. Ordinary baseline lessons alone do not qualify. An administrator sees all plans. A duty officer sees assigned dates. A sponsored planner sees authorised dates until the end of each date in Singapore or loss of sponsor access. Show pending applicants only their own request status.

Open plan resumes a date. Add new suspension date opens the available starting options. Create blank standalone plan uses the available staff and asks for confirmation. Opening an existing date preserves its plan. Back to dates returns to the list. History can restore a saved version as a draft. Confirm plan, Apply to Roster and staff publication remain separate.

The date list does not reproduce every earlier control. Compare the old manager actions for renaming, moving, deleting and recovering deleted plans separately from draft version recovery. The earlier custom staff and period setup, card and mat editor and native file exchange also require separate review. Do not infer full parity from the date list.

SRC 255 renames the Roster Home tile to **Manage school-wide absences**. The destination and permissions stay the same.
