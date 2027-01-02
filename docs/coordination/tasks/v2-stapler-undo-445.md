# Return to the saved STAPLER revision on complete undo

Model: Codex. Claimed 2 January 2027 at 14:27 Singapore on codex/v2-stapler-undo-445.

After PR 445. SRC 280 and 282. The mobile rehearsal of PR 443 showed a full undo still prompted for a duplicate save. Preserve earlier unsaved work and authenticated review guards. No live plans.

## Result on 2 January 2027 at 14:40 Singapore

Classic Undo now recognises the exact entry plan, including after a successful save. Returning to a saved plan clears the local pending state and encrypted tab copy. Returning to an earlier unsaved draft keeps its lessons and setup. A new edit invalidates an older management Redo. Plan management can undo one visit together. The editor keeps per command Undo while open. The lock must still belong to the same user and tab.

Passed 399 targeted service and offline cases and 23 original planner browser cases during implementation. After the management fix, six focused browser checks passed. The new two move scenario originally toggled selection on the second click. It passed after the test used two actual drags and checked both destinations. The tests also cover lock renewal, first save, recovery, reopening, teacher links, previous local edits and no duplicate write.

No schema, live lesson, legacy, configuration or authority changes. Revert the V2 bridge, management changes and generated editor together for rollback. Keep version 204 or later. No school cutover. Await hosted tests and a separate release record.
