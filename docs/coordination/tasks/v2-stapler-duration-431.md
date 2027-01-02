# Preserve the duration of a parked STAPLER break

Model: Codex. Claimed 2 January 2027 at 12:53 Singapore on codex/v2-stapler-duration-431 after PR 431. SRC 275, 280 and 282. Independent reproduction in the original planner moves a parked break from two fifteen minute periods into one thirty minute period. V2 rejects reopening it.

Study the actual v0.9.9y code. Test the original move and reset through native interchange, V2 saving, recovery and applied supervision on an isolated school. Keep accurate timing, class and staff safeguards. Reject gaps and changes to the duration. Preserve the original behaviour of moves that must shift actual lessons. Do not touch live records, uploaded baselines, production controls or legacy code. Verify rollback reader compatibility before release.
