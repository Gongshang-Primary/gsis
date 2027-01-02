# Read only the needed saved timetable days for staff

Model: Codex. Claimed 2 January 2027 at 22:25 Singapore on codex/v2-dated-lessons-492.

After PR 492. Measure signed in day, personal timetable, week and directory reads with a full synthetic term. Reduce parsing and repeated relief calculation without weakening original lesson checks, changing saved records, caching staff data or invalidating old imports. No production actions. Claude reviews the exact head.

## Evidence

The staff timetable loaded the entire 55 day school term for a single date. The revised reader uses SQLite to locate the relevant saved parts and checks the selected dates against the original index. It uses the full reader for reuse, missing boundaries or an older layout. It preserves the existing date, staff, period, membership and source validation. No new index, cache, migration or school write. The demand calculation still validates each effective lesson when there is no absence, without matching subject patterns for cover that cannot arise.

Compared the same 96 synthetic teachers and 576 lessons per day against PR 492. All 120 paired responses matched byte for byte. With four warmups and 20 alternating measured pairs per action, median local time in ms was 129.4 to 19.7 for the selected date, 44.7 to 8.7 for the personal view, 137.0 to 82.8 for the directory, 103.9 to 57.2 for a teacher and 199.2 to 98.4 for a class. Worker input for the dated lesson chunks went from 3,678,560 to 262,144 characters. SQLite still inspects the first date in each chunk. This is a busy local host, not production latency.

A second fixture in local workerd read 2 or 3 of 24 complete chunks for individual dates and 5 to 7 for weekly views. It checked the first, middle and last weeks, Unicode labels and all ten dated and weekly responses. Split boundaries, damaged chunks, changed date evidence, invalid lesson fields and duplicate rows have automated coverage. The earlier wider run caught a superseded expectation for a saved TG. After the PR 492 correction all 511 focused checks passed. The Worker build passed in dry run.

## Handover

Full regression and authenticated checks remain open. No deployment, messages or changes to official Classic service. Roll back this reader independently to PR 492. No storage rollback is needed.
