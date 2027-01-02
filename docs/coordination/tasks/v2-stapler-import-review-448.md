# Show changes to recess defaults and relief links before replacing a plan

Model: Codex. Claimed 2 January 2027 at 14:53 Singapore on codex/v2-stapler-import-review-448.

After PR 448. SRC 280 and 282. Import JSON can hide changes that affect Reset recesses or Review existing relief. Compare recovery actions, without relying on matching row identifiers. Synthetic plans only.

## Local result on 2 January 2027 at 14:56 Singapore

Import JSON now compares reset periods and the lessons behind relief links, including a parked break and separate original or displaced cards. A renumbered card that keeps its meaning is unchanged. The warning is visible before consent. The incoming list shows the reset periods. No file format or saved data changes.

109 focused checks and 20 browser scenarios passed. The synthetic P6 break with reset P5 changing to P7 failed the preview check before correction, both placed and parked. New and removed link checks passed, including retention of the unlinked lesson in Card Pit. The local original editor also completed a JSON round trip, a custom break change and linked relief review. No live import or changes to legacy or permissions. Revert the V2 review display and recheck reset and relief links manually if needed. Preserve version 204 or later. Await hosted verification and release.
