# Use verified timetable gaps for regular staff

Model: Codex. Claimed 2 January 2027 at 23:23 Singapore on codex/v2-verified-relief-498.

After PR 498. SRC 316 supersedes the regular hours interface. Retire regular period overrides in the UI and eligibility path. Keep historical fields intact and daily ad hoc activation separate. Test shifted bells, actual source and employee restrictions with synthetic fixtures.

SRC 316 supersedes the regular Staff override interface. On imported and applied dates, derive relief periods from verified membership and actual commitments. Regular history can neither open nor close a period. Preserve old records, refuse obsolete schedule submissions and leave dated ad hoc activation separate. Respect the real 13:30 boundary and P0 restriction for FAJT and SRE. The four fifths workload does not imply a day off. Keep meeting gaps separate from relief.

Synthetic results. 16 of 32 independent SQLite cases initially failed. All 32 and 94 focused tests including those 32 now pass. The wider local service group passed 1530 of 1552 in its first run. All 204 in the five affected files passed after correcting fixtures, meeting expectations, earlier publication conflict reporting and the unlinked combination expectation. The local Chromium run passed 29 of 30, and the delayed Apply R page passed separately with the original limits. Original and ad hoc fields retained. No live data edits. Separate work remains for the general relief window, manual Contacts support and simulation. Classic remains official.
