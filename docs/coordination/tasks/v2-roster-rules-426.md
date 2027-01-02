# Unsaved rule changes

Model: Codex. Claimed 2 January 2027 at 12:13 Singapore on codex/v2-roster-rules-426 after PR 426. SRC 275 and 282. Review nested paths 16 and 19.

The original Roster marks changes in Manage Absence Type and Recess Regression as unsaved. The V2 report form and Daily Notify already protect local edits but the rule forms are not connected to the same navigation checks. Reproduce date changes, return to Home, refresh, attempted save and discard on synthetic cases. Do not change school settings, past reports, notification recipients, authorisation or the official Roster. Roll back to the last verified V2 release.

12:26 Singapore. Reproduced both unsaved date changes before the guard. Manage Absence Type now compares the displayed order, options and periods, including earlier types with omitted defaults. Reversing an edit clears the warning. Recess changes use a separate comparison after the period controls initialise. Cancelling a navigation, clearing a plan or replacing it with another one leaves the edits in place. The administrator can still discard the work explicitly. Failed saves keep the warning.

Independent UAT caught two additional issues. A partial time returned an empty value and could remove a saved restriction. Deactivating a plan could silently apply a pending group rename. All three new regression cases failed before correction. Native input validation now prevents saving and reordering with a partial time. Save name preserves an unfinished plan without saving its dates and periods. Plan edits cannot rename a group. The administration role is unchanged.

Thirty eight service and manual checks passed locally. All six focused browser cases passed. The expanded partial time case also passed twice with a cancelled return Home, a restored 09:30 limit and a second edit clearing one time segment. No live setting was changed.
