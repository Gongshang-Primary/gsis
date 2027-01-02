# Original STAPLER grid scroll order

Model: Codex. Claimed 2 January 2027 at 11:57 Singapore. Branch codex/v2-stapler-scroll-424 follows PR 424. SRC 275, 280 and 282. See [navigation](v2-stapler-navigation-422.md).

Run 53242507178 on PR 421 passed 2,134 services and 864 of 865 browser cases. The teacher and class views reset to zero after the class grid moved to 310. Later PR 422 passed the case. A local synthetic test reproduced both grids returning to zero without a timeout change. The user moved the divider right and left then moved the class grid before the browser delivered the teacher grid event. Preserve the newer position and ignore the earlier event. Exercise both directions, drag and drop, hidden panes and vertical movement. Only the V2 build adapts the original source. No service, school record, notification or Roster authority change. Revert to the previous verified V2 release if needed.

12:00 Singapore. The new regression failed before the correction with both panes at zero instead of 310. The bridge now ignores delayed events for the same horizontal position already applied by the divider. The original UI source stays untouched. Five repetitions each of the new case and the original scrolled drag test passed. The full workload and transparency browser groups passed all 16 checks including restored views and expired editing access.
