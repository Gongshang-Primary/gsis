# Reduce STAPLER work per move and restore

Model: Codex. Claimed 2 January 2027 at 18:45 Singapore on codex/v2-stapler-grid-performance-465.

After PR 465. SRC 290 to 292. Measure the original editor in V2 using the 100 teacher fixture. Eliminate repeated full plan comparisons and redraw work when a lesson moves. Preserve locked editing, validation, undo, filtered views, comparison ghosts, instructions, recess, recovery and the official Classic site. Synthetic test records only.

## Implementation and checks

The embedded V2 editor now installs the initial plan through the same Classic validation and freeze step as later edits. A second baseline check of an immutable plan keeps that property. Resolve normalised class names once per comparison and compare one effective day. Single lesson moves carry a tile ID through Undo and Redo. Repaint its teacher and class slots, including original classes and any other cards in those slots. Keep existing fields, markers, scroll positions and selections. Use the whole matrix for structural edits, hidden targets and merged recess slots. The official Classic source is unchanged.

On the synthetic 100 teacher, 40 class, 480 lesson fixture, each move or Undo removed 2345 cells before the change and zero afterwards. The first run through recovery exposed a keyboard focus regression because the destination cell now survives the move. Compare the plan identities instead. The two focused browser retests passed, including simulated recovery failure. 409 related Node checks passed. Full hosted checks and independent traffic verification are separate. Revert this change as a unit to restore the previous V2 renderer. No change to saved data.
