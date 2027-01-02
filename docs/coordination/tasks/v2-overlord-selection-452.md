# Clear OVERLORD booking controls when selection is cleared

Model: Codex. Claimed 2 January 2027 at 15:21 Singapore on codex/v2-overlord-selection-452.

SRC 282. Isolated Dashboard test and correction after PR 452. Integrate shared class file support before the next release. Check that clearing Inspect any booking clears details, inspection, return and photo actions. Synthetic data only. No inventory or booking writes on live services.

Model: Codex. Before the correction the empty selector still displayed the previous notes, Return and View photos. Use the initial Nothing selected state when a booking is cleared. Recheck that the buttons and notes are gone and reselect before completing the synthetic return. All 106 service and component checks and 31 local browser cases passed. No live booking selected. Dot 447A confirmed Dashboard dates, expand and compact and search only. Roll back the viewer with its matched Worker after verifying current traffic. No schema or configuration changes.
