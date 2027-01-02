# Roster v0.9.9y workflow inventory

**Recess placement**  The [original planner](../roster-update/public/roster-stapler-model.js) moves a placed break through adjacent lessons one period at a time. A parked break has no vacated lesson slot. Place it on continuous periods of the same total duration, including a single longer period. Check displaced cards in the Card Pit. Reset restores the original break and leaves displaced teaching for review. Follow the [synthetic checks](ROSTER-ACCEPTANCE.md) before testing a saved date.

Reference build [dd51f4a2](https://github.com/Gongshang-Primary/gsis/tree/dd51f4a2d0147ae0f6c1a75f6ef4877b41da153f/roster-update/public). This is a source inspection and a checklist for a signed in reviewer. A matching tile does not prove the workflow works. Record each path as passed, blocked, changed or missing with build, role and evidence. Use disposable data in an isolated environment for mutations. Stop before any write during production inspection.

## Staff and duty workflows

The [original allocation guide](../roster-update/public/roster-learning.js) includes [personal calculations](../roster-update/public/roster-calculations.js), ordered rules and a prompt for reading the log. V2 How relief works keeps these on one page. My calculations uses the same account and dated quota request as Relief calculations. The guide does not permit editing or applying R. Missing publication evidence is not a zero. Personal figures and duty history are excluded from the copy prompt. The log is the evidence for a past choice. Keep any completion rate unavailable without verified completion records.

For an applied STAPLER day without a linked pattern, read the original and applied comparison followed by Calendar week. Missing days are unavailable. A linked alternating timetable keeps its Odd and Even grids and exports. In Statistics, use the displayed record number to follow teachers with matching names within the authorised report. Check unknown teacher days separately from known periods. [Rehearsal criteria](ROSTER-ACCEPTANCE.md) cover both workflows.

Report Absence follows the Classic lesson review and arrangements flow in `roster-update/public/roster-operations-ui.js`. In V2, the author can revisit each selected teacher and day, group adjacent matching lessons, enter optional instructions and choose cover by period. Keep arrangements returns to the draft. Only submission creates the report.

In an open form, narrowing and restoring the dates retains matching notes and proposals within the reporter's permissions. The common note clears on a changed selection. Recheck the lesson and colleague before saving. A changed lesson or expired review can leave a separate read only copy of earlier instructions for the original teacher and date. A replacement account must choose afresh. See [draft recovery acceptance](ROSTER-ACCEPTANCE.md).

1. **Report Absence** → select teacher chips within role scope → inclusive dates → relief choice → reason and conditional detail → select all, clear or toggle individual periods including free time → review without writing. Check a free period alone, a school closure, no baseline and overlapping reports. Open the overlap options to keep, shorten, merge or edit only where permitted.
   * Relief instructions → teacher → date → group consecutive matching lessons. Split on gaps and class, group or venue differences. Preserve each draft across switches. Test blank notes, No relief instructions, lesson text and a general note separately.
   * Own arrangements → partial name → refresh → select one teaching period → same column free slot for cover or eligible existing class for combination → remove or replace choice → Keep arrangements. Close without keeping and compare. Check a concurrent report and a now unavailable colleague. Leave remaining lessons for allocation. Check proposal state independently from report persistence and delivery.
   * Submit → verify receipt, retry the same request after a lost response, inspect history and pending requests. Do not send a duplicate on retry.
2. **Manage reported absences** → filter and page → view → edit date and periods → edit relief instructions → retry check → save. Check select all matching across pages, delete selected, cancel and Excel scope. Verify users see their own records.
3. **Assign Relief** → date → intake → review report → choose coverage → inspect peer requests → apply → review later changes. Test withdrawal, history, stale reports and conflicting coverage. Compare online with local draft, recover or keep latest and reconcile uncertain saves.
   * Planner → by relief teacher or absent teacher → lesson → candidates → relief, combine, clear assignment, mark no relief or return to automatic allocation. Compare Auto allocate and Auto fill blanks. Verify a protected choice survives a rerun.
   * Inspect workload, class point of view, relief Excel, unpublished changes and teacher visibility separately. Verify queued actions, stale candidate refresh and cancellation.
4. **Daily Notify** → check current draft and publication → quiet mode → teacher visibility → all versus affected recipients → acknowledgements → delivery review. Inspect retry and partial failure separately. No live sends.
5. **Absences by Date** → date range → Absent Teachers or Relief Assignments → selected date → review and export. V2 label is Manage school-wide absences.
   * When opening from Home, only the selected dates are requested for review. Each date uses its own duty permissions. A later confirmation still affects only the chosen day. Open Assign Relief for the full editor.
6. **Manage Ad-hoc relief** → existing contact or new contact → whole day or individual periods → add or update for day → edit or remove → private duties link → contact review. Check expired access without copying links into evidence.
7. **Stapler** → Suspended Timetable Advance PLannER → refresh dates → check saved and confirmed revisions independently, access, editing availability, plan title and past view. Check baseline derived and blank standalone creation separately.
   * Staff → select date → choose SMC sponsor → request access → pending. SMC → requests → approve or reject → optional comment → confirm. Verify the grant applies to one date and a different date stays restricted.
   * Management → rename, change date, delete, restore, reset history and abandoned lock. Published history must retain its original date. Check lock acquisition, release, lost access and recovery JSON.
   * Workspace → teacher and class grids → card editor → row or period bulk change → suspend, custom class, add teacher, Pit and recess reset → undo and redo → save → confirm. Compare saved draft with confirmed revision and operational schedule.
   * Offline JSON → preview recovery → match names → apply → review existing relief → reassign or remove → export Excel. Test conflicting revisions and interrupted save.
   * V2 offline JSON → check that the dated file and destination plan both list the shared forms and their levels. Import a single lesson for 4A and 5B with the group Blue, Green. Move it from 5B and verify the card moves in 4A and the teacher grid. Undo, redo and save. A missing, duplicate or conflicting class must block replacement.
   * [Standalone planning](ROSTER-UI.md#standalone-plans-and-period-editing) → named plan without staff → period intervals → add teachers and classes → row and column edits → review custom times and linked staff before Apply. Inspect an interrupted save using the earlier copies in the same tab.
8. **WhatsApp Inbox** → conversation search and paging → older messages → image or audio retry → reply or template composer → delivery status and refresh. Verify access loss, stale open thread and failed actions.
9. **Check Availability** → directory → multiple people → date and periods → common free times → refresh and retry. Check suspended lessons and reported free periods.
10. **Timetable** → teacher, class or TG → date → regular or suspended view → odd or even week → print or PDF → Excel. Check early, late and blank cells, consecutive lessons and selection after a date change.
11. **Daily Updates** → selected date → visible assignments → teacher detail → acknowledgements. Check hidden publication and replacement.
12. **Statistics** → calendar or fairness data → filters → date and row paging → table or chart → detail → export. Check totals with and without filters.
13. **Baseline Timetable** → saved catalogue → current or upcoming → name, validity, teacher count → activate today, Excel, prune and show pruned. Verify effective dates independently of metadata.
   * Upload → parse → resolve one clash with radio cards per teacher, week, day and period → inspect teacher links → optional preview → save → retry same save. V2 accepts missing lesson labels and uses editable odd and even weeks with holidays off by default.
14. **My Relief Duties** → upcoming, past and colleague requests → inspect instructions, acknowledge, approve or reject with reason. Verify the recipient gets only the assigned lesson information.
15. **Learn about Auto Allocation** → rules → allocation log folder → explanation prompt with rules → copy. Compare original allocation, manual overrides, accepted peer choices and later publication. Attribute an edit to the authenticated actor only when recorded.
16. **Recess Regression** → inspect settings and resulting timetable effects. Test a date with and without a recess rule.
17. **SMC Duty Roster** → date and duty members → edit → confirm → save → check home display and scoped access.
18. **Custom Notifications** → inspect saved name settings → add, edit and remove → verify audience before any send.
19. **Manage Absence Type** → add, edit, reorder or deactivate → save → inspect Report Absence choices and period restrictions.
20. **System Config** → employment rules, allocation preference order, exclusions, subject rules, groups and families, consecutive and workload limits, summary times, period settings. Check restore defaults, cancel, unsaved draft and save.
   * Inspect name bridges, Drive backup and daily reports, report settings and recipients separately. Check missing identity and unavailable provider.
21. **Opening balances** → paste → preview matched rows → compare frozen Google data proposal → apply to grid → export CSV or save. Check unmatched rows and cancellation.
22. **Prune records** → month → preview → archive → view records → more records → open archived copy. Verify recovery before destructive testing.

## Verification across screens

Repeat [the account, report, planning and timetable checks](ROSTER-UI.md#reviewing-a-change-before-release) across the relevant rows above. Confirm the receipt for an uncertain save before submitting again. Compare the active report and publication after changing one period, releasing it and confirming a different lesson. Check exports after reopening the same revision.

## Source navigation

Each link leads to the implementation at the inspected revision. Dynamic controls, disabled states and role specific paths still require browser verification.

### roster-acknowledgement-ui.js

[load](../roster-update/public/roster-acknowledgement-ui.js#L20) · [refresh](../roster-update/public/roster-acknowledgement-ui.js#L64)

### roster-delivery-review-ui.js

[draw](../roster-update/public/roster-delivery-review-ui.js#L9) · [load](../roster-update/public/roster-delivery-review-ui.js#L23)

### roster-operations-ui.js

[renderDaily](../roster-update/public/roster-operations-ui.js#L6) · [render](../roster-update/public/roster-operations-ui.js#L14) · [restorePublicationFlows](../roster-update/public/roster-operations-ui.js#L76) · [restoreAuto](../roster-update/public/roster-operations-ui.js#L93) · [refreshKnownReference](../roster-update/public/roster-operations-ui.js#L121) · [recoveryDemands](../roster-update/public/roster-operations-ui.js#L246) · [recoverableDrafts](../roster-update/public/roster-operations-ui.js#L254) · [reviewDraftChanges](../roster-update/public/roster-operations-ui.js#L270) · [restoreDraft](../roster-update/public/roster-operations-ui.js#L283) · [pruneIntakeDismissals](../roster-update/public/roster-operations-ui.js#L419) · [saveIntakeDismissals](../roster-update/public/roster-operations-ui.js#L421) · [deleteIntakeHistory](../roster-update/public/roster-operations-ui.js#L438) · [drawIntake](../roster-update/public/roster-operations-ui.js#L467) · [chooseIntakeCoverage](../roster-update/public/roster-operations-ui.js#L493) · [reviewIntake](../roster-update/public/roster-operations-ui.js#L515) · [refreshIntake](../roster-update/public/roster-operations-ui.js#L568) · [assignmentSource](../roster-update/public/roster-operations-ui.js#L590) · [assignmentSourceHtml](../roster-update/public/roster-operations-ui.js#L595) · [showProgress](../roster-update/public/roster-operations-ui.js#L602) · [chooseAssignDate](../roster-update/public/roster-operations-ui.js#L633) · [openingChanged](../roster-update/public/roster-operations-ui.js#L649) · [openingValid](../roster-update/public/roster-operations-ui.js#L650) · [openingControls](../roster-update/public/roster-operations-ui.js#L651) · [openingDrawRows](../roster-update/public/roster-operations-ui.js#L659) · [openingPasteRows](../roster-update/public/roster-operations-ui.js#L672) · [openingShowPreview](../roster-update/public/roster-operations-ui.js#L677) · [openingPreview](../roster-update/public/roster-operations-ui.js#L688) · [openingProposal](../roster-update/public/roster-operations-ui.js#L703) · [openingExport](../roster-update/public/roster-operations-ui.js#L726) · [loadOpeningBalances](../roster-update/public/roster-operations-ui.js#L729) · [saveOpeningBalances](../roster-update/public/roster-operations-ui.js#L735) · [openingDraw](../roster-update/public/roster-operations-ui.js#L743) · [renderOpeningBalances](../roster-update/public/roster-operations-ui.js#L753) · [render](../roster-update/public/roster-operations-ui.js#L757) · [refreshRecords](../roster-update/public/roster-operations-ui.js#L767) · [loadDate](../roster-update/public/roster-operations-ui.js#L781) · [drawAllocationRun](../roster-update/public/roster-operations-ui.js#L818) · [reviewAllocationUpdates](../roster-update/public/roster-operations-ui.js#L855) · [refreshAllocationVersion](../roster-update/public/roster-operations-ui.js#L860) · [refreshCurrent](../roster-update/public/roster-operations-ui.js#L868) · [applyAllocationPatch](../roster-update/public/roster-operations-ui.js#L899) · [refreshSavedAllocation](../roster-update/public/roster-operations-ui.js#L905) · [draw](../roster-update/public/roster-operations-ui.js#L1007) · [drawTeacherDaily](../roster-update/public/roster-operations-ui.js#L1025) · [renderChips](../roster-update/public/roster-operations-ui.js#L1084) · [drawReport](../roster-update/public/roster-operations-ui.js#L1111) · [drawInstructionPrompt](../roster-update/public/roster-operations-ui.js#L1137) · [drawDraftInstructions](../roster-update/public/roster-operations-ui.js#L1143) · [submitAbsence](../roster-update/public/roster-operations-ui.js#L1152) · [refreshArrangementSummary](../roster-update/public/roster-operations-ui.js#L1191) · [drawInstructions](../roster-update/public/roster-operations-ui.js#L1194) · [ownArrangements](../roster-update/public/roster-operations-ui.js#L1245) · [drawAbsences](../roster-update/public/roster-operations-ui.js#L1328) · [renderTable](../roster-update/public/roster-operations-ui.js#L1329) · [exportRows](../roster-update/public/roster-operations-ui.js#L1340) · [deleteEntries](../roster-update/public/roster-operations-ui.js#L1341) · [openEntry](../roster-update/public/roster-operations-ui.js#L1342) · [saveEntry](../roster-update/public/roster-operations-ui.js#L1387) · [instructionDialog](../roster-update/public/roster-operations-ui.js#L1395) · [drawByDate](../roster-update/public/roster-operations-ui.js#L1420) · [drawDailyRelief](../roster-update/public/roster-operations-ui.js#L1425) · [drawQuiet](../roster-update/public/roster-operations-ui.js#L1439) · [refreshQuiet](../roster-update/public/roster-operations-ui.js#L1444) · [drawAssignRelief](../roster-update/public/roster-operations-ui.js#L1457) · [drawDailyNotify](../roster-update/public/roster-operations-ui.js#L1483) · [drawManualRecovery](../roster-update/public/roster-operations-ui.js#L1532) · [drawPlanner](../roster-update/public/roster-operations-ui.js#L1537) · [renderEntry](../roster-update/public/roster-operations-ui.js#L1560) · [renderCandidates](../roster-update/public/roster-operations-ui.js#L1578) · [renderNoReliefControl](../roster-update/public/roster-operations-ui.js#L1604) · [installReliefTools](../roster-update/public/roster-operations-ui.js#L1616) · [installReliefExport](../roster-update/public/roster-operations-ui.js#L1644) · [exportRelief](../roster-update/public/roster-operations-ui.js#L1686) · [drawAcknowledgements](../roster-update/public/roster-operations-ui.js#L1703) · [loadHistory](../roster-update/public/roster-operations-ui.js#L1716) · [drawTeacherOverlay](../roster-update/public/roster-operations-ui.js#L1723) · [drawDuties](../roster-update/public/roster-operations-ui.js#L1743) · [drawAdhoc](../roster-update/public/roster-operations-ui.js#L1754) · [drawCustomNotifications](../roster-update/public/roster-operations-ui.js#L1788) · [drawRecessRegression](../roster-update/public/roster-operations-ui.js#L1803) · [drawTypes](../roster-update/public/roster-operations-ui.js#L1816) · [drawPrune](../roster-update/public/roster-operations-ui.js#L1833) · [openArchiveMonth](../roster-update/public/roster-operations-ui.js#L1844) · [load](../roster-update/public/roster-operations-ui.js#L1847) · [openArchivedItem](../roster-update/public/roster-operations-ui.js#L1858) · [load](../roster-update/public/roster-operations-ui.js#L1861) · [refreshAppliedIntake](../roster-update/public/roster-operations-ui.js#L1885)

### roster-stapler-ui.js

[loadError](../roster-update/public/roster-stapler-ui.js#L6) · [drawLease](../roster-update/public/roster-stapler-ui.js#L25) · [restoredPending](../roster-update/public/roster-stapler-ui.js#L64) · [restoreDraft](../roster-update/public/roster-stapler-ui.js#L117) · [releaseAbandoned](../roster-update/public/roster-stapler-ui.js#L138) · [confirmUnavailable](../roster-update/public/roster-stapler-ui.js#L147) · [editable](../roster-update/public/roster-stapler-ui.js#L149) · [importOffline](../roster-update/public/roster-stapler-ui.js#L152) · [reviewRelief](../roster-update/public/roster-stapler-ui.js#L189) · [drawAbsences](../roster-update/public/roster-stapler-ui.js#L203) · [refreshAbsences](../roster-update/public/roster-stapler-ui.js#L209) · [drawComparison](../roster-update/public/roster-stapler-ui.js#L252) · [drawMeta](../roster-update/public/roster-stapler-ui.js#L260) · [drawPlanningNotes](../roster-update/public/roster-stapler-ui.js#L261) · [drawTables](../roster-update/public/roster-stapler-ui.js#L268) · [drawPit](../roster-update/public/roster-stapler-ui.js#L285) · [openDate](../roster-update/public/roster-stapler-ui.js#L292) · [confirmationLabel](../roster-update/public/roster-stapler-ui.js#L358) · [renderDateList](../roster-update/public/roster-stapler-ui.js#L362) · [loadDates](../roster-update/public/roster-stapler-ui.js#L387) · [renderWorkspace](../roster-update/public/roster-stapler-ui.js#L396) · [editTile](../roster-update/public/roster-stapler-ui.js#L460) · [applyBulk](../roster-update/public/roster-stapler-ui.js#L468) · [applyPeriod](../roster-update/public/roster-stapler-ui.js#L479) · [applyClassField](../roster-update/public/roster-stapler-ui.js#L491) · [applyTeacherField](../roster-update/public/roster-stapler-ui.js#L498) · [editClass](../roster-update/public/roster-stapler-ui.js#L513) · [exportExcel](../roster-update/public/roster-stapler-ui.js#L541) · [drawRequests](../roster-update/public/roster-stapler-ui.js#L566) · [load](../roster-update/public/roster-stapler-ui.js#L568) · [confirmPlan](../roster-update/public/roster-stapler-ui.js#L618)

### roster-duty-ui.js

[confirmAction](../roster-update/public/roster-duty-ui.js#L11) · [draw](../roster-update/public/roster-duty-ui.js#L17) · [load](../roster-update/public/roster-duty-ui.js#L36) · [save](../roster-update/public/roster-duty-ui.js#L42)

### roster-settings-ui.js

[restorePending](../roster-update/public/roster-settings-ui.js#L20) · [renderDraft](../roster-update/public/roster-settings-ui.js#L35) · [load](../roster-update/public/roster-settings-ui.js#L36) · [save](../roster-update/public/roster-settings-ui.js#L44) · [drawDriveBackup](../roster-update/public/roster-settings-ui.js#L52) · [drawDriveDaily](../roster-update/public/roster-settings-ui.js#L58) · [drawConfig](../roster-update/public/roster-settings-ui.js#L63) · [drawSharedSubjects](../roster-update/public/roster-settings-ui.js#L69) · [drawPreferences](../roster-update/public/roster-settings-ui.js#L76) · [drawSubjectExclusions](../roster-update/public/roster-settings-ui.js#L82) · [drawRules](../roster-update/public/roster-settings-ui.js#L85) · [drawOptions](../roster-update/public/roster-settings-ui.js#L93) · [drawConsecutiveRules](../roster-update/public/roster-settings-ui.js#L104) · [drawRows](../roster-update/public/roster-settings-ui.js#L108) · [drawSubjectBusiness](../roster-update/public/roster-settings-ui.js#L119) · [drawGroups](../roster-update/public/roster-settings-ui.js#L130) · [drawFamilies](../roster-update/public/roster-settings-ui.js#L133) · [drawWorkloadRules](../roster-update/public/roster-settings-ui.js#L140) · [drawSummaryTimes](../roster-update/public/roster-settings-ui.js#L148) · [drawPeriodSettings](../roster-update/public/roster-settings-ui.js#L157) · [render](../roster-update/public/roster-settings-ui.js#L163) · [drawNameBridges](../roster-update/public/roster-settings-ui.js#L171) · [drawReport](../roster-update/public/roster-settings-ui.js#L185) · [drawReportSettings](../roster-update/public/roster-settings-ui.js#L195) · [drawRecipients](../roster-update/public/roster-settings-ui.js#L199)

### roster-inbox-ui.js

[drawList](../roster-update/public/roster-inbox-ui.js#L35) · [drawConfiguration](../roster-update/public/roster-inbox-ui.js#L44) · [loadList](../roster-update/public/roster-inbox-ui.js#L53) · [selectThread](../roster-update/public/roster-inbox-ui.js#L67) · [loadThread](../roster-update/public/roster-inbox-ui.js#L69) · [drawThread](../roster-update/public/roster-inbox-ui.js#L83) · [selectedTemplate](../roster-update/public/roster-inbox-ui.js#L108) · [drawComposer](../roster-update/public/roster-inbox-ui.js#L109) · [loadTemplates](../roster-update/public/roster-inbox-ui.js#L122)

### roster-learning.js

[render](../roster-update/public/roster-learning.js#L13) · [loadRules](../roster-update/public/roster-learning.js#L18)

### roster-statistics-ui.js

[render](../roster-update/public/roster-statistics-ui.js#L31) · [loadCalendar](../roster-update/public/roster-statistics-ui.js#L42) · [loadFairness](../roster-update/public/roster-statistics-ui.js#L49) · [load](../roster-update/public/roster-statistics-ui.js#L56) · [draw](../roster-update/public/roster-statistics-ui.js#L80) · [drawTable](../roster-update/public/roster-statistics-ui.js#L112) · [drawChart](../roster-update/public/roster-statistics-ui.js#L117) · [showDetails](../roster-update/public/roster-statistics-ui.js#L127) · [exportTable](../roster-update/public/roster-statistics-ui.js#L133)

### roster.js

[installSuspendedPreview](../roster-update/public/roster.js#L23) · [showPreloadStatus](../roster-update/public/roster.js#L29) · [restoreCalendarContext](../roster-update/public/roster.js#L92) · [requestApi](../roster-update/public/roster.js#L102) · [showHomeTimetable](../roster-update/public/roster.js#L200) · [saveHomeRelief](../roster-update/public/roster.js#L217) · [showHomeRelief](../roster-update/public/roster.js#L234) · [refreshHomeRelief](../roster-update/public/roster.js#L239) · [showHomeDuty](../roster-update/public/roster.js#L247) · [refreshHomeDuty](../roster-update/public/roster.js#L255) · [refreshInboxBadge](../roster-update/public/roster.js#L266) · [load](../roster-update/public/roster.js#L271) · [selectedTimetable](../roster-update/public/roster.js#L318) · [changeDate](../roster-update/public/roster.js#L366) · [render](../roster-update/public/roster.js#L376) · [refreshTimetableDay](../roster-update/public/roster.js#L391) · [renderImportClashes](../roster-update/public/roster.js#L491) · [importModel](../roster-update/public/roster.js#L504) · [saveUpload](../roster-update/public/roster.js#L544) · [showRetry](../roster-update/public/roster.js#L564) · [savePending](../roster-update/public/roster.js#L572) · [selectionLabel](../roster-update/public/roster.js#L594) · [loadAvailabilityDirectory](../roster-update/public/roster.js#L621) · [loadAvailability](../roster-update/public/roster.js#L636) · [open](../roster-update/public/roster.js#L657) · [choose](../roster-update/public/roster.js#L658) · [exportPages](../roster-update/public/roster.js#L663) · [drawTimetable](../roster-update/public/roster.js#L676) · [exportTimetables](../roster-update/public/roster.js#L708) · [drawAvailability](../roster-update/public/roster.js#L723)

## Follow up checks against the working controls · 2 January 2027 SGT

1. Inspect renderDateList, navigateDate, views, drawPit and drawComparison in roster-stapler-ui.js. Check the date list and independent panes before comparing V2. V2 supports drag and click placement on the same board. Focus Pit returns to the mounted grids. Compare teacher and time totals separately from the card list.
2. Review ownArrangements in roster-operations-ui.js with an unsaved absence and an existing duty. V2 keeps unconfirmed proposals in the absence record. A peer request and acceptance belong to Lesson cover. Merging time preserves the saved notes and proposals.
3. In roster-statistics.js and roster-statistics-ui.js compare a teacher with no recorded absence periods against a teacher with missing evidence. Keep missing dates separate from zero relief, and published names separate from current draft names. See the [acceptance scenarios](ROSTER-ACCEPTANCE.md).

## SRC 280 and 281 · Connecting the original editor and daily comparison

1. In **Shared STAPLER**, choose a date and the starting point. After the date exists, choose **Open STAPLER**. This opens the actual [v0.9.9y workspace](../roster-update/public/roster-stapler-ui.js) with its [model](../roster-update/public/roster-stapler-model.js), controls and grids. [The V2 build](scripts/build-classic.mjs) selects the editor and its dependencies. V2 owns the session, date list, access requests, draft protection and saved versions. The previous planning controls remain under **Open plan** or **Plan management**.
2. Check Teacher POV, Class POV and Card Pit together. Select a tile, then its destination. Alternatively, drag the tile. A selected card stays selected after a move. Click it again to deselect. Use the divider to resize or scroll both views. The comparison uses the starting timetable stored for this date. Review grey cards, exact intervals and unmatched details. A copy, blank plan or changed staff link does not prove a starting baseline.
3. Choose whole cohort or individual recess movement. Review displaced cards in the Pit. Check any planning notes for breaks and suspensions that have no matching Classic representation. Use Plan management for those records. Plan guests do not create Contacts. An officer links staff before Apply. Recheck any change to a linked replacement, original or displaced lesson through Review existing relief.
4. Use **Save to online** to validate the draft and check the saved revision. Choose **Confirm** separately. Only the duty team can Apply in Plan management. Publication remains a separate decision. Refresh after an uncertain write and check history before taking another action. Recovery JSON covers one date only. Plan staff and times are checked before import. Excel includes the teacher and class projections and leaves private reasons out.
5. In **My Relief Duties**, compare the two timetable rows under the same period headings. Today follows Singapore time even when another duty date is selected. The upper row includes the released day, absences and relief. The lower row uses the corresponding frozen baseline. Check the status for an unknown baseline, an unavailable publication or reference hours. An empty cell alone does not establish availability.

## Reviewing an original STAPLER plan

On small screens, Teachers, Classes and Pit jump to the corresponding original pane. Controls returns to the heading. These shortcuts do not change visible views or move cards. Use Cancel loading to leave a stalled editor download.

In the officer comparison, a uniquely matched replacement with identical lesson details and identical teacher identities appears under Changed card links. Check existing relief before applying. Ambiguous matches remain under Changes to Roster. The preview keeps the actual card identities and does not alter history.

1. From Shared STAPLER, select **Preview STAPLER** on a saved date. Inspect both grids, the Card Pit, filters, period headings, starting day differences and any permitted absence markers. Refresh online records and close the preview. Preview excludes unsaved cards and takes no editing lock.
2. For a synthetic editing date, choose **Open STAPLER**. Check the date and lock. A changed school clock requires a fresh review. Move a card by keyboard, click or drag. Compare its original period, undo, redo, leave for Plan management and reopen the local draft.
3. Apply a change to a period. Class POV includes cards with a class. Teacher POV also includes classless lessons and standalone groups. Search does not limit the operation. Check the scope and select **Preview changes** before applying. Inspect the new and unchanged counts.
4. Check workload notes after editing and undoing. If week evidence or access is missing, no total can establish eligibility. A manager can suspend a dated teacher even when the starting timetable is blank. Review the mat, reason and Pit before saving.
5. Export Excel for the day. For a verified week an administrator can also use **Export week Excel**. Inspect the selected day against the current draft and the other days against the matching imported week. A workbook does not save or confirm a plan.
6. Save, refresh and confirm a test revision. Try the row and period controls after each step. Check for a recovery warning in the planner before closing a draft. Confirm records agreement without changing the working day. Only an administrator or the assigned duty officer may apply the current confirmed version. Apply immediately shows the timetable for that date to all Roster users. It can affect venue bookings. New drafts, restores and confirmations leave the applied version visible. Daily Notify releases relief separately.

## Personal and absence records

1. Check My Relief Duties using Singapore today while a different work date is selected. Compare the published row and usual baseline under the same times. Review Today, Upcoming and Past duties by period, class or group, venue, source and instructions.
2. A cancellation removes the affected duty from current assignments. Check its date and earlier acknowledgement separately. An unverified publication, broken account link or missing time must not produce a positive receipt.
3. On a synthetic absence with several teachers, review each outcome. Check the original reporter and the latest verified editor for each instruction. A lost reply requires checking its saved result before any retry. Keep confirmed rows out of Retry unresolved.

## Reviewing a changed absence selection

1. Select two adjacent lessons. Enter instructions, an individual note and an eligible colleague proposal. Choose No relief instructions and accept the omission.
2. Change the end date, add another teacher or shorten the range. Review again. The omission stays selected. The old general note clears and the form explains why. A valid colleague arrangement remains independent of omitted text.
3. Narrow the start date. Review the remaining teacher and day. Only matching lessons can recover instructions and proposals. The current preview must still allow the proposed colleague. A new recipient does not inherit the old note.
4. Open My Relief Duties. Check Updates to acknowledge and My published duty history. Review the original hours and exact receipt for an issued duty. Earlier publications do not replace the current one. A publication, an acknowledgement and a delivered message are separate records.

## Checking the original STAPLER grids and Today

1. Open Suspension dates. Use Preview STAPLER for the latest saved revision. When a newer draft exists, preview the earlier confirmed revision separately. Check the revision labels. Refreshing a preview must never start editing.
2. In a synthetic editable date, use Manage recess to add a break for an extra class. Drag it on its row or into Card Pit. Select the break to choose a time or return it to the grid. Reset recesses includes parked breaks. Review displaced cards before proceeding.
3. In Manage suspensions, choose a linked group. Check its reason and periods on every affected class. Removing a marker leaves the cards in the Pit. Undo restores the marker. Fit periods changes the laptop layout only.
4. As a teacher, choose My suspended timetable for a published date. Check the two aligned rows and the final period. On My Relief Duties, Today still means the current day in Singapore. Without a verified publication, an empty row cannot establish availability.

## Every route into STAPLER · 2 January 2027 SGT

1. Starting from the upload, a working timetable, staff only, a standalone day or a confirmed copy all require review. Check the chosen date and starting point first. Cancel must leave the plan and lock unchanged.
2. Leave **After starting** on **Open STAPLER** for the original teacher and class grids and Card Pit. Choose **Stay in plan management** to review setup first. Plan management inside the editor returns to these controls.
3. Check a short final school period against the same day in My Relief Duties. The configured starting time is kept. The last school period ends after 30 minutes or at midnight, whichever comes first. Explicit standalone end times are separate.

## Shared classes and personal comparisons · 2 January 2027 SGT

1. Open the original editor in a test school. Move one lesson with two classes and one teaching group along either of its class rows. It should move in both rows and stay with its teacher. To move only part of the lesson, review the card membership first. Dropping on another class asks before replacing the class list.
2. A period edit includes rows hidden by filters. A teacher or class row edit also includes its lessons in Card Pit. Preview changes reports the scope without changing the draft. Use Apply to row or Apply to period, then Undo to reverse the whole local edit.
3. Check the proposed date before leaving the planner. An incomplete year keeps the current grids. For Change date on a saved plan, compare the original and destination recess periods. Use a separate plan if recorded defaults for a carried break differ.
4. In My Relief Duties read the note below the two rows. The usual baseline can come from an upload or the working day used to start a STAPLER plan. Earlier releases can show the original cells even if the source is unknown. A later upload must never change the original comparison.

## Add or link a teacher in original STAPLER

1. With editing access and permission to manage plan staff, select **Add teacher**. On a saved or untouched plan, choose a published timetable name and **Review published link** or **Review staff link**. Check the name in **Plan staff**. **Save staff revision** writes a new plan revision and returns to both grids.
2. For a local guest, choose a published name and use **Add selected teacher**, or choose **Add guest teacher** and enter a display name. The person stays a planning guest even if the displayed name matches a published teacher. Review any cards, then use **Save to online**. If there is an eligible published match, choose **Plan staff** in the planner. Select **Link a planning teacher**, check both names and the card counts, then save the staff revision.
3. For classless support, choose **Add from Contacts** or **Link a planning teacher to Contacts**. Check the name and status. Saved cards stay with the same planning row. Review any detached notes. Inactive staff may be planned, but their duties must be parked before Apply. MK staff and ambiguous matches are excluded.
4. A manager must review the active support duties at Apply. Each link is checked again on that date. No class, teaching group or relief cover may use it. No regular baseline staff, R, ad hoc periods, access rights or messages are created.
5. If no match is available, check Deploy or reassign the guest’s lessons before Apply. Card Pit, recess and suspension markers alone do not require a link. A new staff revision must be confirmed separately. These links leave Contacts and the working day unchanged.
6. To create a permanent record, save local edits first. Choose **Add teacher** then **Add new teacher**. Enter the basic name, Singapore mobile and employment modifier. Check the default SRE against the actual appointment. Review similar names with Contacts. An exact name or mobile match blocks creation. For a different person only, tick the confirmation after review.
7. Choose **Create inactive teacher**. This adds a permanent inactive entry and a dated planning row together. Ask the Contacts administrator to complete the profile. Closing the plan does not delete the contact. A lost reply offers **Retry same creation**. After leaving the date, refresh and check both Contacts and the plan before trying again.

## Earlier Google history

In My Relief Duties choose **View earlier Google history (read only)**. Official Roster opens in a new tab and checks the existing account. The archive starts with My relief history. Its coverage notice determines the cutoff. Choose **My Calculations** for earlier figures or **Statistics · SMC / Admin** for an authorised date range. The same route is in V2 under **My calculations** and **Statistics → Data coverage**.

Keep the Google archive, newer official Roster dates and V2 publications separate. A gap in one source does not establish zero duties. Opening a link does not import balances or change availability.

## Undo in the original planner

Use **Undo** or **Redo** for each change while the grids are open. If Undo returns to the saved revision, you can review a published link again without saving a duplicate. On a new plan, save the first revision before confirming.

If you opened a local draft, Undo keeps the changes you brought into the planner. On returning to **Plan management**, you can undo the unsaved changes from one visit together. A new edit replaces any earlier Redo choice. Saving online starts a fresh history.

## Staff eligibility in Roster V2 offline

Choose **Download STAPLER**, then **Roster V2 offline**. Include the selected roster only on an authorised device. In **Staff**, open **Unavailable for new relief** to check any restrictions from the download. The dated exception for a daily teacher applies only for the available periods.

Save the HTML copy or the local JSON to keep this information. The file cannot check later changes in Contacts. Use a fresh download if eligibility changed or if you started with a file from before this correction. Keep any unsaved work as a separate copy. A staff spreadsheet or a new aSc timetable alone cannot establish eligibility.

## Check current absences while planning

A plan manager can select **Refresh absences** for the open date. If you edit while the check runs, check again when prompted. **Reported absent** marks the verified school period. Moving a lesson or using Undo does not move the absence. The latest check follows you between the grids and Plan management. If verification fails, select **Retry absences**. An unverified period gives no evidence of availability.

## Before replacing a plan from JSON

Check **Relief links and recess defaults**. A recess can stay at the same time but reset to a different period later. Check the period on each side of the arrow. When you remove a relief link, restoring the original teacher may leave a displaced lesson in Card Pit. Check the cover and the linked lesson. Cancel if the proposed changes are unintended.

## Write planning instructions

1. Open the date in Plan management and start editing. Choose **Files** then **Write planning notes**. On a phone open **Plan tools** first. You can write notes without importing a file.
2. Choose **New date note** for general instructions. For a lesson, search by teacher, period, room or subject. Check the full duty shown below the list. A new instruction covers one period for the whole team. An existing instruction keeps its reference and covers all listed periods and teachers. Resolve any changed duties first.
3. Enter one change and choose **Keep in local draft**. Use Undo to reverse it. Preview, save the draft and check the saved revision separately. Open **Planning notes** in STAPLER to search the saved text. Clear the search to see all notes again.

These notes stay with the dated plan. They do not reach staff or appear in timetable exports, relief messages or timetable recovery JSON. Keep your source privately.

### Private planning notes backup

1. Start editing the date in Plan management. Resolve changed instructions first. Choose **Files → Download private planning notes**. Verify the date, version and any unsaved changes. Choose **Download private JSON**. Keep it with the separate timetable backup in authorised school storage. The text, relevant planning aliases, names, duties and times are readable. Do not forward this file.
2. Restore the correct lessons on the same date before restoring instructions. Choose **Files → Restore private planning notes** and open the private JSON. Read both sets of notes. Check the source revision and local draft label. Different dates, different names or links, changed duties and different period times cannot restore an attachment.
3. Acknowledge the review and choose **Replace notes in local draft**. This replaces only the notes. Use Undo to return to the previous notes. Preview the draft, save it separately, then reopen the date and check the text.

## Dated changes from a worksheet

### When Excel governs the day

For 4 to 7 January 2027 use one verified source per date. Check the Classic draft first. The owner has withdrawn the earlier instruction to retain lessons for omitted teachers. The complete Excel source governs these four dates. Keep unresolved duties in a private exception list. Never transfer a duty between similar names or substitute an absence for a blank day.

Use the example below with `mode` set to `authoritative`, remove `represented` and include **all** verified assignments for that date. In **Files → Import timetable rows**, choose the file or paste it. **Use the mode in the file** recognises this option. For a full file marked `replace`, explicitly select **Replace all and park prior lessons** before **Review rows**. A partial file cannot be used for this action.

Check **Teacher matches**, **Class matches**, **Teacher periods**, **Original starting lessons** and **Teachers losing all active lessons**. Compare each teacher and period with the source. A team of two over three periods counts as six teacher periods. Check the total for the Card Pit. Only incoming assignments will be active. Every prior active lesson moves to the Pit with its original teachers and periods. Existing parked lessons, mats, suspensions and breaks remain unless a specific break move was reviewed. The upload, starting comparison, absences and availability do not change.

Accept the reviewed rows locally. Check both grids, the original grey cards, the Pit, rooms and instructions. Undo reverses the whole import. Preview, save the draft, reopen it and check totals before releasing the lock. Repeating the same assignments in another row order or correcting only notes does not park another copy. A different set of assignments parks the current active set again. Leave Confirm, Apply and publication untouched.

### File preparation and other modes

Use [Classic first](../roster-update/public/roster-stapler-ui.js#L152) for the official draft. Its [Offline plan reader](../roster-update/public/roster-stapler-model.js#L336) checks the date, weekday, week and uniform period length. One tile describes one teacher and one period. An administrator resolves uncertain identities for that import only. The [import](../roster-update/public/roster-stapler-model.js#L448) rebuilds from the original, clears mats, parks represented teachers’ baseline cards and replaces each of their whole days including blanks. Missing teachers revert to the original baseline. A conflicting break can move to Card Pit. Check all sheet names and weekdays. An ignored tile can still cause the teacher to count as represented. Preserve a recovery copy before importing. Review locally before saving. Keep the Classic draft unconfirmed.

### V2 review

1. Choose the date in Shared STAPLER and open the existing plan. For a new date, inspect the dated upload and choose Start from uploaded baseline once. Teacher counts can differ from Classic. Never transfer identifiers from a different plan.
2. In Plan management choose Start editing, then Files and Import timetable rows. On a phone open Plan tools first. Choose a prepared JSON file or paste its contents. Original Excel sheets require transcription. This control does not interpret merged cells, room codes or source abbreviations.
3. Use the exact ISO date, plan teacher names and class labels. Check merged blocks against Period times. Split gaps into separate references. For a shared lesson list all teachers together. For a classless duty use an empty classes array. Do not turn absence, course or time off notes into lessons.
4. Choose Review rows. Resolve unknown labels explicitly and review again. Corrections affect only this import. Check unlisted teachers, withdrawn and retained lessons, recess, rooms and directions. No new contact, room or class is created.
5. Acknowledge the details, then choose Use rows in local draft. Check the simultaneous grids, Card Pit and grey comparison. Use Undo in Plan management to return to the previous local state.
6. Choose Preview draft and check the server review. Save draft creates a new version. Reopen and verify the version, duties, planning notes and rooms. Release the lock. Do not confirm, apply or publish during this exercise.

The following example replaces one teacher’s entire day, including blank periods. The other teachers keep their current V2 lessons. Use mode `overlay` without `represented` to replace only listed teacher periods. Use mode `replace` without `represented` for the entire active date including teachers absent from the file. Linked relief must be reviewed first. Existing mats, suspended cards, parked cards and class breaks remain. To move an existing break include a separate row such as `{"ref":"D4","recess":true,"classes":["1A"],"periods":[3]}`.

```json
{
  "format": "gsis-stapler-rows-v1",
  "date": "2027-01-04",
  "mode": "teachers",
  "represented": ["Example One"],
  "notes": ["Open the hall before assembly."],
  "rows": [
    {"ref":"A6","teachers":["Example One"],"periods":[0,1],"subject":"Welcome duty","classes":[],"venue":"North gate","instruction":"Collect passes."},
    {"ref":"D6","teachers":["Example One"],"periods":[2],"subject":"Orientation","classes":["1A","1B"],"group":"Blue","venue":"Hall"}
  ]
}
```

Planning notes are private to people with plan access. They stay with the saved revision. Open Planning notes inside the planner or expand them in Plan management. A changed duty must be reviewed again. Recovery JSON and timetable exports do not include these notes. Retain the source file privately. A different date needs its own reviewed source.

Check every assigned name, including exact matches and listed blank days. Keep distinct people separate even if only a role or suffix differs. Stop if a verified match is missing. To clear only the active lessons of specified teachers, use `mode` set to `teachers`, a nonempty `represented` list and `rows` set to `[]`. Check the names in the clearing warning. Omitted people keep their lessons. A shared lesson requires all its teachers.

If an instruction no longer matches a duty, choose **Review changed instructions** in Plan management. Check each source reference, teacher and period. Choose **Keep as notes in local draft** to retain the original text separately, or undo the change. A partial import shows these notes before you accept it. Linking a guest keeps affected instructions under the original names as previous notes, even if the displayed name stays the same. Use a fresh reviewed row to attach directions to a new duty.

Reopening a saved draft keeps the same checks. If a grid move changes a duty, return to Plan management to review its instructions before saving. Renaming or deleting a custom class in **Plan classes** keeps affected instructions as previous notes under their original class. Other duties keep their instructions.

### Compare the two grids after importing timetable rows

Expand **Active lessons** during review or in Plan management after reopening. Teacher POV counts one active card per teacher and period. Class POV repeats each card for every listed form class. Both counts exclude breaks, grey originals, extra TG views and the Card Pit.

An independent plan without a linked baseline uses the aSc teacher sequence for that date when available. This affects display only. It cannot create a weekly workload link or change the starting comparison. If the source is unavailable, the saved plan sequence remains. When importing a Classic file, review the added forms and teaching groups on the grids before saving.

Teacher rows use the saved aSc order. Unmatched teachers retain their plan order at the end. Classes and teaching groups follow the published Deploy Info list, level by level. Each level lists forms in school order followed by its teaching groups. A shared group can appear under each relevant level. Only rows represented in the plan or its comparison are shown. A TG row displays the original cards without becoming a new form, recess or class drop target. If an ordering source is unavailable, retain the dated rows.

In each period show all active cards first and all grey comparisons below. With no active lesson, retain the original alone. The comparison uses the same saved starting cards after edits, Undo, refresh and reopening.

Subtract teacher periods without a class from Teacher POV. Add the extra appearances of shared lessons. For example, 540 teacher periods with 34 classless periods and 146 extra appearances give 652 class appearances. The list headings count rows. A row can span several periods.

Check the day note count, duty instructions and covered teacher periods separately. Open **Planning notes** to search all the text. A team of two teachers with one instruction for three periods contributes six teacher periods. Instructions awaiting review do not count towards coverage.

Check **Teaching groups without a class**, **Other duties without a class** and **Lessons in several classes**. A classless duty can be correct. Keep the original group label and verify its classes against the source before assigning membership. Never create a class to make the totals agree.

### Check bookings before applying a saved STAPLER version

Open the saved version in plan management as the administrator or officer on duty. Review the count beside the plan stages before confirming, even if a staff link still needs work. The count is for new conflicts with confirmed bookings on that date. It uses the same room aliases, linked spaces, buffers and bell times as Apply. It excludes the Pit, suspension markers and breaks. Save any local edits and review again.

Check affected bookings in Venues. Confirm records agreement only. In Apply to Roster, recheck the count and date and approve cancellations only with authority. If a booking or room change invalidates that review, refresh the plan. A failed Apply preserves the timetable, bookings and editing lease. A successful Apply can cancel conflicting bookings and trigger the normal Venues notices. Daily Notify remains separate.

### Automatic cover and exchanges

The V2 allocation engine version 8 takes open lessons in period and demand order, including during backfill. Changing the order of lessons in a file must not decide which class loses cover. An exchange can move a sequence of new automatic choices when each displaced period can be covered. Check the movement in Allocation log. A manual, peer, published, started or otherwise protected duty stays in place. If the check cannot complete, the exchange does not take effect.

The regular relief pool uses the dated baseline or applied STAPLER staff links, the current Deploy and Contacts records and school bells. The policy default checks timetable gaps. Explicit restrictions and confirmed days off take precedence. New automatic cover needs positive remaining R. It must fit the employment rules, workload limits and earlier commitments. Review remaining gaps and capacity before any release.

### Duty summaries and publication

Check the actual duty roster, configured school day, current templates and dispatch settings. The default evening check starts at 16:00 Singapore time for tomorrow only. An older version looked ahead to the next saved day. In WhatsApp dispatch, read Duty date alongside When and Due. Duty date comes from a recorded duty team summary, even when delivery occurred on a different day. A blank cell gives no evidence of the target. Check each recipient and status separately. An earlier matching submission can suppress a repeat after an upgrade. Never infer a missed message from the absence of another entry. A successful check can have no gaps and no automatic run. The duty summary, publication and any notices to covering teachers are separate operations.

In System config › System rules › Duty SMC WhatsApp summaries, an administrator can review and save both lists together across all dates. The existing V2 schedule remains every half hour from 16:00 through 21:00 and 05:45, 06:00 and 06:15 until changed. Restore default summary times proposes the Classic cadence including 21:30, 05:30 and 06:29. Enter up to 96 distinct HH:MM values per list. Evening covers tomorrow only from 16:00 to 23:59. Morning covers today from 00:00 to 06:29. Clear a list to disable its checks. A saved change removes queued work and retry options for removed times. It does not change dispatch, categories, officer assignment, automatic allocation or the separate 06:30 notice. New custom checks expire after 30 minutes or at midnight or 06:30, whichever comes first for that phase.

Review later changes per recipient and roster date. A new officer gets a first status. Replacing the absent teacher, accepting peer cover or moving a duty can require an update even when totals stay constant. A private note edit or a sort does not. Compare the latest recorded submission across routine evening and morning checks. An unresolved outcome stops another automatic summary for that date and recipient. The 06:29 final allocation and 06:30 outcome are separate. Check receipts before relying on delivery.

### Colleague cover and notices

Before accepting, check the lesson time and the recorded venue. When a peer arrangement changes, open My Relief Duties for the current periods. A partial cancellation lists the cancelled lessons and the remaining duties. Check long lists in Roster.

In Daily Notify, review delivery for the teacher and roster date. A provider acceptance is separate from a teacher acknowledgement. Do not resend an accepted notice for the same assignment. Changing or releasing the duties again cannot settle an earlier submission whose outcome is unknown. Resolve it in dispatch history before reviewing the current duties.

### Trace a decision for one roster date

In My Relief Duties, use Why this duty? under Assigned By. Review the saved time and venue, who ran the original allocation, any applicable manual override and the separate publication action. This is a read only action. Acknowledgement remains a separate step.

In Allocation log select the roster date and Download daily log. The plain text name uses the date in Singapore. For 2 January 2027 it is `2027 01Jan 02 - log.txt`. The file starts with the oldest publication visible to staff. Each later visible version follows with its own identifier and recorded evidence. The individual View log and Download text actions remain available. A local download is not proof of an upload.

A retained choice keeps its original run. Counts cover recorded checks at selection, not every possible candidate. Do not infer that a missing check failed. The dated reviewer can inspect private revisions and recorded alternatives separately. Never use the current directory, rules or clock to fill gaps in older evidence.

### Daily log in a Shared Drive

Configure the verified staff group as reader. The daily log uses a separate folder from the published relief report. A domain reader alone is insufficient. Do not grant public access. An administrator must connect Drive in Roster. The browser checks the folder and saves a reservation for the date before writing. It checks the resulting file and records a receipt for each publication it contains. Earlier individual receipts do not change.

A later release can extend only the exact earlier text. An independent edit, unexpected access or missing file version stops the update. After a lost response, use Retry pending with an administrator tab connected. If the bytes already match, the tab records the pending receipts. If replacement is unresolved, verify the remote version and contents with the administrator. Do not delete the reservation, force a second upload or replace an earlier file manually. Closing the tab stops retries. Hiding a date does not revoke downloaded or shared copies.
### Select periods for cover

In **System config** open **System rules** and select **Periods requiring relief**. The general default is P0 through P12 inclusive. Unticked lessons stay on the timetable and count as occupied. Existing duties remain protected until reviewed. New assignments and publication use the configured periods. Clear an affected decision or restore the period before release.

The grid follows the dated upload, lessons and bells. A shorter day retains settings for later periods. Check **Use these rules for new dates too** before saving. Other saved dates keep their own rules. Employment exclusions can narrow the selected periods. They cannot widen them.

### Regular teachers and daily ad hoc staff

Use the actual date. Roster checks the saved baseline or applied STAPLER timetable, current Deploy and Contacts links, absences, prior commitments, positive remaining R and configured limits. A blank lesson period alone does not authorise a duty. Roster counts teaching and relief together for consecutive limits. The configured break subject patterns still apply. FAJT and SRE cannot take P0 or a slot ending after 13:30, even if the bells move.

A four fifths appointment reduces weekly workload. It does not imply a day off. Report absence if a teacher is away. Only daily ad hoc staff need activation for the date and periods. A meeting gap is independent of relief eligibility and does not confirm attendance.

**Review R** means automatic relief needs a fresh workload check. A missing workload or a new calculated allowance below a recorded calculated opening withholds automatic cover. The saved balance stays intact. The server records the calculation source on changed Apply R values. Existing unmarked balances and intentional Staff edits retain their earlier treatment. Roster still checks the current employment cap.

Apply R separately for each date after earlier days are final. It subtracts earlier published relief in that week. The engine counts assignments on the working date. Review later openings again after correcting an earlier publication.
### Next day summary window

Use the next calendar date in Singapore for both the evening draft and its duty summary. A Friday evening does not start a Monday plan. A missing timetable, explicit closure, unverified day or fully suspended day cannot move the check to a later date. A verified weekend teaching day still qualifies. An empty demand list can still produce an initial duty summary. Never infer publication or a successful draft from this message.

Check the actual recipients and delivery history before enabling notices. Existing uncertain, sent or delivered records stay in force. A timing change does not automatically resend an earlier submission.
## Report the same date again

In Report Absence choose the dates, teachers and periods. If existing periods overlap, choose **Review combined absence**. Check the earlier records, proposed times, periods before and after, and any confirmed timetable cover. A later entry can bridge two reports. A covered selection with the same details needs no second save. Adjacent periods and separate dates can still be submitted directly.

1. To add an absence, choose **Continue to instructions**. Keep the existing records and enter only the instructions for this contribution. Submit once. Review any changed notes and confirm. A different reason or relief choice stays on its own contribution. The existing record keeps its original author and notes.
2. To shorten or correct a specific report, go back and choose **Edit existing**. Review the periods that would become available. Saving a shorter report changes only that record. Another valid report can still cover the same period. Cancel absence removes only the selected record.
3. If another person edited the same periods while the form was open, refresh and review the latest entries. After a lost response use **Retry same report** or **My save receipts**. Never resubmit just to obtain another receipt.
4. Confirmation, publication, existing duties and charges stay separate. Calendar changes alone do not release a colleague, replace published instructions or publish relief. Check **Lesson cover** for confirmed periods. Keep cover while any valid report needs it.

The date, teacher and period identify unavailable time. A partial clock interval can block a period without covering the entire period. Where Contacts provides a unique school identity, a new report records that identity. Earlier records without a verified identity retain their original account evidence.
## What staff can see on a school date

1. Open **Timetable** or **Check availability**. A valid saved baseline for the selected date appears immediately to every signed in Roster user. No separate publication or permission switch is needed. Choose a teacher, class or teaching group to see the weekly patterns. The current date and timetable source appear above the grid.
2. A saved or confirmed STAPLER draft stays within planning. **Apply** makes the dated suspended timetable visible to staff. The original weekly pattern remains available for comparison. An unrelated date still shows its own baseline.
3. **Daily Notify** controls relief publication. It does not unlock the timetable. Only released personal changes belong in My Relief Duties. An authenticated timetable view shows lesson gaps. Check with the teacher before arranging a meeting. A gap does not show that the teacher is on duty or eligible for relief.
4. Refresh availability to keep the same dated selection where the teacher IDs and names still match. Select teachers again on another date. If the date has no verified timetable, the page says it is not yet available. Never publish relief simply to make lessons visible.
5. For a meeting or lunch choose two or more teachers. Look for **All free**. Confirm blue gaps with the teachers. Lessons, absences and visible Daily Notify duties exclude periods. Private drafts and pending colleague requests do not affect the meeting check. Everyone sees the same result without reasons. Export CSV lists the visible names and periods. Duty staff can switch to **Check relief eligibility** for a separate cover decision.
6. Older applied dates that predate independent snapshots use only their visible suspended publication. Without that evidence the date stays unavailable. An upload or a private edit cannot replace it.
## Colleague requests and the duty clock

1. In **System config**, open **System rules**. The reservation cutoff defaults to 06:00 Singapore time on the duty date. Review the selected date and the option to use its rules for new dates. Existing offers keep their original cutoff. Changing the setting cannot revive a released hold.
2. Asking a colleague reserves the required periods and the colleague until the cutoff or the first lesson starts, whichever comes first. A suggestion in an absence report alone creates no hold. **Assign Relief** shows pending periods. Unfilled periods still count. Auto and Fill gaps leave them alone during the hold.
3. After the cutoff a teacher may still ask or accept while the lesson is needed, unfilled and unstarted. The next valid assignment takes precedence. An earlier acceptance remains protected and counts towards R even below zero. Other eligibility, availability and employment checks still apply.
4. A decline or withdrawal releases the hold immediately. A late reply cannot displace assigned cover. The meeting view shows released duties and ignores proposals and reservations.
### Scope of a planning request

1. Choose the date and sponsor. Request access to that plan. If the date has no plan, the approved teacher can start it. If someone else starts a plan first, request access again.
2. Saving, confirming and renaming keep the same plan. Move, delete, restore, reset and recovery end earlier approvals and pending requests. A new approval reveals only the new plan history. Older work stays available to authorised managers.
3. If the sponsor ceases to be both a Roster administrator and a duty officer for that day, the request expires. Returning to the role does not restore access. A teacher with independent management rights retains them.
4. An older request with no recorded plan scope appears expired. Request fresh approval. No manager access or editing token transfers with approval.
### Sponsored Apply

1. The approval dialog names the teacher and date. Read the scope. Approval allows that teacher to edit, confirm and apply that plan. Apply may cancel overlapping confirmed room bookings. An earlier approval limited to editing and confirmation grants no activation rights.
2. Save and confirm the plan. In Classic, choose **Plan management**. Review the version and impact before **Apply to Roster**. An authorised planner needs no second approval. If staff availability needs review, contact the duty officer. Only authorised managers see the attendance details.
3. Check the dated timetable after Apply. No relief assignment is released by this action. The teacher does not gain permission to change the duty team, view absence markers, configure staff or publish relief. If the response is interrupted, verify the applied version before taking any further action.
### Keep a dated plan independent

1. Start with the timetable for the selected date. New copies remember the original teaching rows, form classes, form rooms and recess defaults. A later baseline change cannot add a class or supply a missing recess time. Earlier plans without this class record continue to use their existing class and recess checks.
2. Reopen the plan to compare it with the original. Review the current absences. If the original teacher, class, subject and period still match on the same school clock, Roster can request cover for that lesson even when it has since disappeared from the baseline. A different date or a new assignment needs its own check.
3. Apply uses the saved teacher labels. Roster still checks current identities, availability, absences and R. To change an applied teaching row, edit the dated plan. Applying a plan does not change the baseline or release relief.
### Check relief before Apply

On a future, unreleased date, a duty officer can see the number kept, reopened, ended and unfilled. A room change by itself keeps the existing decision. If the assigned teacher now has another lesson or has reported an absence, the period reopens for manual assignment or Fill gaps. A lesson that no longer needs relief disappears from the count.

A deliberate manual blank still counts as unfilled. Auto leaves it alone. No relief keeps its reason and stays outside the unfilled count. Both decisions expire if their lesson disappears. The audit records the totals for the applied version. Check the resulting duties before Daily Notify. Applying the timetable does not send a teacher relief notice.
### Check colleague agreements after a revision

If a colleague accepted P2 to P4 and now teaches P3, the P2 and P4 agreements remain. The request shows the remaining periods. Only P3 needs a new decision. A room move alone keeps valid cover. Check the current room in the released duties. The request keeps the original agreement.

An unanswered offer expires if its periods, lesson or recipient availability change. The teacher can send a new offer. A matching pending offer keeps its original deadline. Notes stay with the same confirmed absence and teaching periods. Bringing back a removed lesson does not restore a retired offer or note.
### Revise a date after Daily Notify

Check the affected periods before Apply. Each earlier duty keeps its issued record and charge. A duty that has started cannot be changed. Check the school clock and the earlier timetable if you see a warning about different times.

The applied timetable becomes visible immediately. Released relief stays on the last Daily Notify record. Check the number of changed duties, resolve open periods and review Daily Notify before affected staff are due to teach. Apply alone leaves a hidden release hidden.
### Split lessons with existing relief

Keep the original card for one part of the lesson. Keep the same teachers, class and subject across the original periods. Apply checks the complete split against the previous timetable. Different rooms appear separately in the request details. Review any changed room or freed period before Daily Notify. A split alone does not give a teacher a second relief charge.
### Duty notice retries

Daily Notify follows the Admin retry for that exact duty notice. A sending or uncertain attempt holds further sends for that teacher and date, even after a timetable change. Check the delivery evidence before taking action. A completed notice shows the recorded masked destination. If another send is eligible after a rejection, compare the previous and current masks before sending.
### Part of a grouped lesson still needs cover

My lessons keeps instructions on the original lesson. If one period starts or an officer covers it, an offer for the whole block expires. The teacher can ask again for each contiguous span still open. The review shows the exact period, time and room. Only a new acceptance for that span can assign those periods and charge R. Reopening a covered period does not restore the old offer. Before the cutoff, an unprotected automatic draft remains replaceable under the existing reservation rule.
### Daily text and pending uploads

New log entries say Not required for No relief and Held for a manual blank. OPEN in the Auto report identifies an unfilled period. Older text retains its original wording. The separate full duty download includes Private duty history in its filename. Keep it with the authorised officers.

A staged reservation alone cannot begin a write. Roster checks the current revision and visibility before authorising the create or append. Hiding a date before this step blocks the write. Once authorised, a write can finish even after Hide. Unverified uploads need a check against the original file. A pending update that may already have reached Drive cannot be repeated blindly.
## Subject families and relief decisions

1. In Review timetable relief check each lesson. A flat subject exclusion removes a lesson from relief. A family exemption keeps an individual lesson available for manual cover and excludes it from the number requiring relief.
2. Check the family and group decision in Assign Relief. By default Chinese and Malay require relief. Tamil does not. An explicit rule for a compatible teaching group takes precedence over its assigned family. A class label alone cannot establish group membership. A broad language lesson without a unique compatible group gets no language preference.
3. Auto, Fill and scheduled runs skip exempt lessons. A shared duty saved for several classes retains its original scope. A new duty can cover just the required classes. Check the subject decision in the run record and the status in the workbook.
4. Teaching support and school operations roles stay outside classroom relief. Check any matching typed ad hoc name privately with Contacts. A name is never a staff link.
### Edit subject rules

Administrators can open Assign Relief, Settings, System rules, Subject families and teaching groups. Review the date. Add or edit a family and enter comma separated codes. Remove references from exceptions before deleting a family.

Expand Teaching group exceptions and inspect the source. Select Use published teaching groups to review the current Deploy edition. Search by subject or group name. Choose a family independently of the relief rule. A group decision wins over an inherited default. Set both choices to Inherit to remove an exception. A group with no unique subject needs review in Deploy. Missing groups can be removed here.

Check the scope for new dates and Save changes. If Deploy changed, refresh and review again. Reopen the date and verify the rule on a lesson. Existing dates keep their reviewed catalogue. Published duties do not change when rules are edited.
### Duty summary retries

A rejected summary may have one authorised retry. The history keeps both records. A retry still sending or with an uncertain result holds subsequent summaries for that officer and date, even if peer cover changes. Review the provider result first. Never repeat an uncertain send. A later slot can send a material update to other verified officers.
### Receiving a duty edit

When you leave the period or press Enter, wait for Duty saved and its revision before choosing another teacher. Other officers can see the new choice while your receipt is on the way. New choices in this editor remain unavailable until the receipt arrives. For an uncertain result, use Retry decision to check the same request. The original period and revision stay attached.
### STAPLER added teachers during import

An added teacher in a Classic or V2 file is a planning identity. A matching school name alone cannot link that person. An administrator managing the date must review a collision in Review teacher matches. The choice applies only to the current file and date. It grants no new school access or relief eligibility. If the people differ, keep them separate. For older files without an added teacher marker, verify the names against the original before replacing a draft.

Check teachers with blank workbook rows before merging. Check the original teacher as well as the replacement before converting relief. An unresolved original teacher blocks Apply even if the replacement has a verified link. The official timetable and starting comparison stay unchanged during import.
### Keep a planning guest when creating an inactive teacher

Save the draft before opening Add teacher › Add new teacher. A date manager can choose one existing guest under Planning teacher to link. Check the current guest, new timetable name, affected cards and instructions. Confirm the same person before saving. This creates one permanent inactive Contact and retains the selected dated row. A matching label alone cannot select anyone. Changes to name, modifier or mobile require a new review.

Existing Pit and grid cards, suspension markers and original teacher references follow the same row. Private instructions are set aside under their original names. Inactive staff remain outside relief and cannot take an operational duty. Only verified active Contacts can be reviewed for classless support. A lost reply can be retried with the same request for the same date, guest and profile. Check Contacts and the saved revision before entering anything again.
### Dated relief and inactive teaching contacts

The administrator or officer on duty for the selected date can open Manage ad hoc relief. Check Add from Contacts first. This dated list includes eligible inactive teachers with a unique mobile. A new person needs a basic name, mobile and employment modifier. Check the timetable name and any similar names. Create inactive teacher writes a permanent inactive profile in Contacts. The separate availability review lets the officer add selected periods to one date. Closing that review leaves the Contact inactive without any assignment. Reuse the saved person after a lost reply or failed activation.

An inactive teacher needs a valid dated availability before allocation. The profile stays inactive on other dates. Support roles remain excluded. A stale name holds that identity on the affected date for review. A name alone cannot link a manual row or establish delivery eligibility. Check the delivery review independently before relying on a private link.
## Rehearse a scheduled draft

Choose the real Roster date and open Simulate allocation as Admin or assigned Duty SMC. Choose Uploaded baseline or Applied STAPLER. For a suspension the operational day must match the frozen Apply grid and recorded school times. Confirm alone creates no applied source. The simulation day is a separate Singapore calendar date. A session starts with the chosen timetable, employment and weekly evidence, recess activations and saved rules, without copying real absence records, requests or cover.

Add, replace or cancel an absence. Use Next check to step through scheduled checks or enter a Singapore date and time and select Check now. A late check evaluates the current slot only. Review assignments, exclusions, remaining R, unfilled periods and the sequence of checks. Keep for comparison retains one result on this page. Undo and Reset replay local steps. A source change requires a fresh copy. Leaving the page removes the scenario.

A simulated check cannot reserve a live slot, change the duty team, publish, contact a teacher or send a message. The simulation does not establish that the live alarm ran.

In STAPLER Add teacher, the search results now take their own space above the actions. For a Classic file that marks a person as an added teacher, a matching name alone cannot attach the guest to a school teacher. An authorised manager must review the identity before continuing.
## Peer decisions in the rehearsal

Use Offer each period separately before adding an absence to test individual requests. Select a simulated teacher under Peer cover. Request a colleague for an available block. Switch to the recipient and simulate acceptance or decline. The sender can withdraw. Choose Move clock only to test time passing without an allocation check. Tentative holds end at the saved deadline or an earlier lesson start. A later reply is possible only while the request is still open, before the lesson starts. A hold alone adds no R charge. Agreed cover counts even below zero.

Verify the simulated team independently under Simulated Duty SMC. Changing a simulated name grants no permissions. The teacher view uses the teacher's weekly visibility even when an administrator operates the page.

In actual and simulated Roster, when a colleague takes a conflicting duty or reaches a verified hard weekly cap, the affected offer stays expired after the other duty is removed. An absence at the offered period also ends that offer. Make a new request if the lesson still needs cover. Other eligible periods stay open.
## Replacing one period of agreed cover

1. In Assign Relief, open the absent teacher and select the agreed period. Choose Review on a free teacher. Check the lesson, new teacher, any workload warning, R changes and the periods the original volunteer keeps.
2. Confirm using the button naming both teachers and the period. Escape, Discard choice or leaving a peer review makes no change. To change a second period, start a fresh review. A started or protected period stays locked. Only the administrator or assigned officer can make this change.
3. Wait for the saved revision. Retry an uncertain receipt with Retry decision. Review a changed roster from a fresh screen. Decision history shows the original choice, the revised cover and the effect on both teachers. R can go below zero. A daily helper has no R entitlement.
4. Review and publish separately. Lesson cover records the agreement. My Relief Duties shows the published commitment. A reported conflict can still be released without a replacement. The untouched periods stay with the original volunteer.
## Rehearse a manual decision

In Simulate allocation, add a simulated duty officer. Choose the period under Cover and select Review simulated duty. Review the class and the teacher, the original commitment, periods kept, R balances and warnings. Only a free eligible teacher can replace a peer. An ordinary gap also supports Combine with a compatible class, Hold open, No relief and Return to Auto. Check the simulation log, advance to the next allocation check and compare. Undo last step replays the earlier choices. A changed lesson or review requires another selection. No operational assignment, receipt or publication is created.
## Rehearse a release and read the result as a teacher

1. In Simulate allocation, choose the virtual time, add a simulated duty officer and prepare cover. Open Release and messages. Choose that officer under View simulation as.
2. Preview changed duties, include missed notices, or release without messages. Check the teachers and reasons for any omissions. Confirm the numbered simulated release. Draft edits stay separate until another release.
3. Use Simulated receipts to explore acceptance, rejection or uncertainty. An accepted submission can later show a delivery or read receipt. A first rejection permits one retry within 15 minutes if the duty is still current and the message has not expired. Only an Admin can retry an actual submission. An uncertain submission holds further notices to that teacher.
4. Open a teacher view. Read the released duties and compare the two timetable rows, including the original captured by Apply where available. Acknowledge for that teacher. A provider receipt never acknowledges duties. Undo a step to see what changed.

These exercises use linked teaching identities only. They do not test phone routing, send messages, write daily files or change the staff timetable. An exercise cannot prove a real release was delivered.
## Review the timetable behind a dated notice

The timetable in My Relief Duties for a notice comes from the current visible release. It includes the duties and absence periods recorded with that release. A later Apply can change the school timetable. Open Timetable to see the latest applied plan. The earlier notice keeps its own saved comparison until a new release replaces it.

If Apply, attendance or a linked teacher account changes before you publish a suspended day, review the recipients again. A later planning draft alone does not change this review. Hiding or replacing a release ends access through its original reference. An older link directs the teacher to review the latest visible publication.
## Morning changes on a suspended day

1. Apply the reviewed plan when authorised. Apply alone does not notify teachers. On the Singapore duty date open Daily Notify. The optional Morning timetable changes category starts off. It needs the approved timetable update contract and an authorised operator.
2. If enabled, preview one combined notice per affected account. Check lessons against the timetable captured at Apply. Include present periods only. Check the exclusions for contacts and unverified comparisons. A future date cannot use a message that says today.
3. A changed timetable can require acknowledgment even without relief. A teacher with relief only keeps the relief notice. A teacher with both changes reviews them together. Unchanged teachers and teachers away for the full day receive no new timetable notice.
4. A correction may still be due after a quiet release or a return to the original plan. Check receipts before any further send. A pending or uncertain submission cannot be resolved by republishing.
5. Open Review timetable update from the dated message. Read the aligned rows and any duties before pressing Acknowledge. A changed release requires fresh review. Read and delivery receipts remain separate.
6. If an absence ends early, release only the affected periods. The released day keeps the earlier lessons, saved instructions and acknowledgement for each unchanged teacher. Review a changed teacher’s combined schedule again. A later Apply stays private until separately published.
