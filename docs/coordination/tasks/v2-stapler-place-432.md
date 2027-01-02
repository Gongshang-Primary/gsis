# Place parked breaks on the V2 board

Model: Codex. Claimed 2 January 2027 at 13:06 Singapore on codex/v2-stapler-place-432 after PR 432. SRC 275, 280 and 282.

Match the original STAPLER parked recess command for unequal period lengths in the V2 board and dialogs. Test an occupied last period, reverse direction, keyboard, click, drag, gaps, reset, undo and duration mismatch. Do not change adjacent lesson displacement on the grid. Retain the compatible service and offline recovery in PR 432 as the rollback point. No changes to school data, the original app, baseline or release authority.

The V2 board now measures a parked break by minutes through the final bell and reports the placement time in the review of displaced lessons. The original adjacent move still requires a matching shift. The first synthetic end of day attempt reproduced the period count rejection. The corrected branch passed 67 service checks and 28 browser checks, including click, keyboard, drag and dialog.

In a separate embedded browser check, the original editor saved P8 and P9 at P6, kept Math parked, then restored both periods on reset. The original date remained unchanged. Clicking the occupied lesson selects it, as in v0.9. Use drag to drop directly on it. A confirmation in the synthetic browser must be accepted before saving. No live record changed. Keep PR 432 as the compatible rollback version once both builds pass verification.
