# Preserve Contacts subject columns and verify Class POV Undo

Model: Codex. Claimed 2 January 2027 at 15:12 Singapore on codex/v2-contacts-and-stapler-review-450.

After PR 449. Integrate urgent V2 Contacts PR 450 from live version 214 without replacing school data. Record its deployment. Recheck failed PR 446 to 449 standalone Classic bulk test adapter against the actual planner. No release until verified.

The bulk fixture reproduced the PR 446 failure because its mock omitted the resetDraft callback. The real host uses it to remove recovery for an unchanged plan or restore the earlier draft. Mirror the host, check the original lessons in the teacher pane, reject any leftover Drama card and compare the entire redone draft. No release code changed for Undo. Exact PR 450 Contacts projection and directory retained.

Validation passed 346 service and offline cases and four browser checks on bulk Undo, warning refresh, Plan management history and lock renewal. The combined local harness attempted Excel export before assets had been built. After npm run assets all 15 directory cases passed including the SS export. Hold production on version 214 pending integrated CI. No school writes.
