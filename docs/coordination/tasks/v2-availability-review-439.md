# Distinguish missing working periods and weekly R from timetable conflicts

Model: Codex. Claimed 2 January 2027 at 13:49 Singapore on codex/v2-availability-review-439.

After PR 439. SRC 275, 281, 282 and Dot 431A. Check the working day for missing relief inputs. Show timetable only gaps for meeting review separately. No change to rates, authorisation, school records or the allocator.

A 96 person synthetic aSc upload reproduced both exclusions in all 17 periods. Import leaves available periods and weekly R blank. Calculating R alone does not authorise working periods. Blank periods can be intentional. A teacher at zero R has a verified balance. Colleague cover uses separate rules.

Check availability counts missing inputs among active baseline staff. The two review buttons keep the selected date and do not save anything. Find meeting time defaults to all recorded conflicts. Show lesson gaps only excludes working periods, absences, relief and pending arrangements, with an explicit warning. The published view is unchanged.

Both new cases reproduced the missing guidance. Seven local browser cases and 132 related service tests passed. No real availability, R, appointments or staff data changed. Revert the two views together if needed. Hold release pending STAPLER screen checks from PR 437.
