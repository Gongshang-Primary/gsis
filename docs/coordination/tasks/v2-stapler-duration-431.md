# Preserve the duration of a parked STAPLER break

Model: Codex. Claimed 2 January 2027 at 12:53 Singapore on codex/v2-stapler-duration-431 after PR 431. SRC 275, 280 and 282. Independent reproduction in the original planner moves a parked break from two fifteen minute periods into one thirty minute period. V2 rejects reopening it.

Study the actual v0.9.9y code. Test the original move and reset through native interchange, V2 saving, recovery and applied supervision on an isolated school. Keep accurate timing, class and staff safeguards. Reject gaps and changes to the duration. Preserve the original behaviour of moves that must shift actual lessons. Do not touch live records, uploaded baselines, production controls or legacy code. Verify rollback reader compatibility before release.

2 January 2027 at 13:05 Singapore. The actual Classic model accepted the parked move. The V2 adapter then failed when converting it back to a draft. The original planner now reopens the moved break, parks an overlapping lesson and resets to the two original periods. The native importer checks elapsed time using both sets of bells. The server retains those bells on changed spans for later backup verification. Apply still requires school hours. A verified reset interval, follow rules and fixed periods stay distinct.

Local evidence includes 423 Classic, STAPLER and recess checks, 132 recovery cases and 24 browser checks. A synthetic recovery rehearsal continued to verify the original break after the school hours changed. An early rehearsal incorrectly modified synthetic settings after inserting deliberately invalid message fixtures. The corrected fixture changes the clock after Apply and before those fixtures are inserted. No live data used.

Stage this revision as the compatible recovery point before enabling the additional V2 board controls. Earlier Workers cannot reopen a saved unequal count break. After new records exist use a version with this reader or a forward correction. Do not restore old school data. The separate V2 board and authenticated saved date UAT remain open.

Independent testing found that the offline day snapshot stripped the original bell evidence. Both offline routes now copy the validated seventeen school starts only when needed. All seven offline day tests passed, including missing timing rejection.
