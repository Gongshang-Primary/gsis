# Protect started periods and keep issued relief on its own clock

Model: Codex. Claimed 3 January 2027 at 01:13 Singapore on codex/v2-stapler-issued-periods-512.

After PR 512. Apply future changes without altering started duties, issued relief, personal receipt times or history. Local synthetic tests only.

Use the earlier of the applicable bells and the issued duty clock. Allow unrelated future edits on a started date. Reject changes to a started class, teacher, room, recess, decision or fixed interval. Preserve all previous visible and hidden duty records until Daily Notify. An officer sees the difference count before Apply, while the sponsored teacher sees no private relief rows.

Five initial synthetic failures reproduced. Local checks passed 1788 service and recovery cases, 25 focused relief cases and three Chromium reviews. The exact start boundary, changed clocks, an interrupted workflow, reapplying over a hidden or visible release and the subsequent publication were exercised without a real send. No rollout, live data edits or cutover.
