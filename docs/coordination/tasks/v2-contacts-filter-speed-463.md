# Reduce Contacts column and search work

Model: Codex. Claimed 2 January 2027 at 18:23 Singapore on codex/v2-contacts-filter-speed-463.

After PR 463. SRC 287 to 290. Profile the Contacts directory on synthetic school data. Reduce work per keystroke and hidden column without changing filter, sort, permission, copy or export behaviour. Keep other V2 tables compatible. No change to school records, legacy services or authority.

## Local evidence on 2 January 2027

The old sheet materialised and resized hidden cells on every input. A test first found four cells in an unselected SS column. Render only selected columns in the directory, keep all column definitions for hidden filters and full Excel export, and change row visibility without rebuilding the header. A first trial still measured an unfinished grid. Delay scroll setup until after the first layout. For identical input sets, median layout fell from 5.1 to 3.6 ms in a seven pass comparison with the first trial. That comparison showed variable long clears. The final comparison below uses the released build as the reference.

Run [benchmark-directory.mjs](../../../v2/scripts/benchmark-directory.mjs) from v2 with the public assets from PR 462 as the argument. Headless Chromium 155, 360 by 780 pixels, four virtual CPU equivalents available to the workspace. Alternate which page runs first, exclude one warmup each, ten runs, 158 synthetic staff and 37 labels. The sample includes one multiword subject. Each cell below gives median and p95 in milliseconds from event start through forced layout. This is a local comparison, separate from live timing.

| Operation | Samples per build | PR 462 | This change |
| --- | ---: | ---: | ---: |
| Open | 10 | 704.3 / 1294.8 | 99.4 / 132.2 |
| Apply columns | 10 | 430.9 / 531.4 | 92.8 / 239.1 |
| SS searches | 40 | 47.6 / 100.4 | 2.7 / 9.3 |
| Clear search | 20 | 125.1 / 218.8 | 21.4 / 64.4 |
| All inputs | 110 | 100.4 / 218.8 | 4.1 / 38.5 |

At 60 Hz each frame has 16.67 ms. Median input to the next animation frame fell from 114.1 to 17.3 ms. Restoring the whole directory still exceeded one frame. The browser drew 632 body cells instead of 9322. Grid child list mutations across the warmup fell from 1513 to zero. No result cap, delay or stored personal data. The timing test runs separately from correctness checks.

Rollback the directory, sheet and associated tests together. Retain PR 462 subject names and class matching. This is a V2 client change. No publication, migration or notification settings changed.

Passed 20 local service checks, 27 Contacts and shared scrolling browser checks, the separate phone rehearsal and all 216 class searches across 36 teaching subjects. No page overflow or script errors. Phone checks used simulated contacts. Hosted and deployment evidence belong to the PR.
