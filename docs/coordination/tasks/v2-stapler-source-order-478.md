# STAPLER source order and comparison layout

Model: Codex. Claimed 2 January 2027 at 20:20 Singapore on codex/v2-stapler-source-order-478.

After PR 478. Preserve aSc teacher order, Deploy Info class and group order and show active timetable cards before grey comparisons across preview and editing. Synthetic browser and service fixtures only. Do not change dated plans, sources or Classic.

## Scope

SRC 300 and 301. The teacher rows use the saved aSc sequence through verified plan aliases. Represented forms follow published Deploy settings, then teaching groups in the same numeric order as Info, repeated in their applicable levels. Group copies remain projections, without class drop targets, additional lessons, identity changes or new recess records. Nonadjacent recess fragments keep the same underlying group move. All active cards precede grey comparisons on full render and after a move.

## Evidence

Before this change the synthetic teacher and class comparisons were 95 pixels above the current lesson. Management sorted teachers alphabetically. Three teaching groups were absent. Both checks now pass. Four Chromium scenarios include 390 and 1440 pixel layouts, multiple active and original cards, a baseline only cell, saved preview without lock and an unchanged lesson array. All 423 focused service checks and five manual checks passed. The independent exercise verified a group spanning P1 and P2, zero preview writes, movement and refresh with all 11 lessons retained. No staff data, changes to the official Classic app or deployment.

## Release

Advisory review on this exact commit. No dependencies on the separate intake experiment. Keep the existing release for rollback. After approval, check authenticated previews of the same saved plans with Dot. No school writes needed.
