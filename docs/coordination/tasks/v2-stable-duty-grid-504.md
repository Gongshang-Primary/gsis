# Keep lesson selection stable and avoid rebuilding candidate timetables

Model: Codex. Claimed 3 January 2027 at 00:22 Singapore on codex/v2-stable-duty-grid-504.

After PR 504. Fix rapid save and selection race, late period visibility on resize, measure candidate rendering and search with realistic synthetic teachers.

An independent test reproduced P2 staying selected after choosing P4. A 25 ms receipt replaced the button during a 150 ms press. Activation now precedes changing the prior duty. An immediate result also keeps selection and details in agreement. The press sequence through P2, P4, P6 and P8 passed. The two officer local Worker test verifies that mouse down leaves the decision tentative, then checks the destination after the receipt. Nine additional client and planner tests passed.

One horizontal viewport keeps the target visible across all rows on resize. Existing candidate lesson strips move with ranking until a dated change invalidates the model. In two matched Chromium trials with 96 teachers, 680 lessons, 103 demands and 1,632 slots, seven period switches per trial had synchronous medians of 202.7 to 40 ms and 197.1 to 55.8 ms. Mean style recalculations fell from 202 to 14.86 per switch. Thirteen search results matched per trial with medians of 16.9 to 6.4 ms and 15.1 to 6.2 ms. Timings vary on shared CPU. Inspected 390 and 1366 pixel synthetic views. P12 stayed visible on resize.

No school changes, publication, deployment or live UAT. Reverting to PR 503 alone risks missed activation. Preserve receipt and hold support when rolling back the editor. Continue peer deadline, support staff and authenticated checks.
