# Read selected absence dates without loading the annual editor

Model: Codex. Claimed 2 January 2027 at 19:31 Singapore on codex/v2-roster-range-review-472.

After PR 472. Scope the existing Absences review projection to the selected range. Preserve duty authorization, hidden publications, confirmation, live refresh and full editor opening. Measure with synthetic school data. No changes to official Roster or live school records.

## Result

Opening an Absences range from a brief view previously transferred the annual editor. Read draft chunks only for selected and authorised days, and publication chunks for selected days with duty access or public visibility. The usual view policy still filters every row. Preserve both boundaries across role checks, navigation, peer updates, refreshed data and lost decision receipts. Reject invalid ranges, full saves of partial data and confirmations outside the review. Timetable editing still opens the full editor.

Five local workerd runs used 187 dates, 200 staff and 600 lessons per day. The two matching dates at revision 61 were identical to the full editor every time. Each range response was 188413 bytes versus 13262449. The respective elapsed medians were 12 and 703 ms in this environment. Every run verified 30 reports, 30 retries, 30 confirmations and 90 distinct assignments. See the [benchmark](../../../v2/scripts/roster-benchmark/README.md).

Local checks passed for 198 targeted tests and 35 browser cases plus a separate second day recovery case. Two related flows passed again with the revised date change. 19 local Worker browser cases passed. No live release claim. No changes to storage, publication, notifications or operational data. Restore the previous V2 build on regression. Old clients continue to use single dates and full state.
