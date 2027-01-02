# Reduce repeated model work for local STAPLER lesson moves

Model: Codex. Claimed 2 January 2027 at 19:00 Singapore on codex/v2-stapler-lesson-model-467.

After PR 467. SRC 290. Use paired synthetic models and Chromium edits to measure repeated comparison, validation and conversion in the V2 embedded Classic planner. Preserve original move, Pit, history, baseline, identity and recovery rules. Retain measured improvements only. No changes to Classic or live records.

## Evidence

The embedded editor may share immutable inputs across a single local lesson move or parking operation. The moved card changes, while earlier plans and all other cards stay frozen. Mutable imports, other operations, structural checks, baseline comparison and the V2 save validator remain in force. Ordinary comparisons use the original model's grey cards. Retired labels and literal slash names still use the membership check.

Local model tests compare the complete result, conversion and differences against Classic. In 30 alternating paired 480 lesson edits, median processing fell from 58.38 ms to 28.15 ms. In ten local Chromium samples per case, move through layout fell from 88.5 to 57 ms with recesses and 110.5 to 68 ms without. The next frame did not consistently improve. These are shared host observations above a 60 Hz frame interval. Alternate cell positioning, sticky label and tile style changes did not give consistent improvement. No CSS changes retained.

413 local service and model checks passed. The browser scale test verified selection, move, Undo, Redo, original comparisons and cohort movement. Reverting this model adaptation restores the prior rendering path with no saved data change.
