# Keep a fully closed Venues register usable

Model: Codex. Claimed 2 January 2027 at 21:40 Singapore on codex/v2-venues-closed-488.

After PR 488 including corrected PR 480. Profile 143 rooms and 22 periods before changes. Improve the all closed booking screen, keep every room accessible and preserve approved booking behaviour. Check keyboard year entry on My bookings. Synthetic fixtures and read only evidence only. No booking, schedule or messaging changes.

## A closed register remains a useful schedule

Open rooms appear by default. Staff can include the closed rooms using an explicit control. When none are open, retain the chosen day, the dashboard with its actual timetable occupancy and the option to inspect all slots. Only administrators see the setup shortcut. The form selection and purpose survive a visibility change. Actual room permissions, bookings, recurrence and message rules do not change.

## Evidence

With 143 synthetic closed rooms and 22 periods, the local board dropped from 7021 to 22 elements. Seven runs per width showed median mount through layout improving from 248.1 to 6.3 ms at 1363 pixels and from 300.2 to 5.2 ms at 390 pixels. The optional full grid still costs 323.6 and 175.9 ms respectively. This is not a production timing claim. Dot observed the live all closed state. No room was opened.

155 Node checks passed. 74 of 75 Venues board checks passed together. The stale owner test was still looking for closed cells by default. It now checks that the room starts hidden, expands it and verifies disabled cells and no approval before reassignment. That and both new checks passed on rerun. Four digit year keyboard input and invalid date rollback passed locally. Live keyboard retest pending. Roll back the UI to restore the full grid by default.
