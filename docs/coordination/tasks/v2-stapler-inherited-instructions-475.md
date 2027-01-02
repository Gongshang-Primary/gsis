# Validate inherited instructions against the proposed duties

Model: Codex. Claimed 2 January 2027 at 19:54 Singapore on codex/v2-stapler-inherited-instructions-475.

After PR 475. SRC 291 and 294. Check saved planning notes after a new visit. Reproduce an edit submitted without a new worksheet and check class management. Keep any changed instructions separate until reviewed. Synthetic tests only. No operational changes.

## Evidence

The previous version saved a synthetic P3 lesson with its P0 instruction still attached after a second visit. The preview and save checked only newly supplied instructions. The class editor also retained the original binding when a custom class changed.

Check the instructions included in the resulting revision, even when the browser sends lessons alone. Refuse to save or confirm an outdated binding. Preserve explicit review in Plan management. Keep historical previews readable. A class rename or removal preserves the affected text under the previous duties in Planning notes. Unrelated classes do not detach instructions.

The two new service regressions failed on the previous code. Chromium on PR 475 saved revision 2 with unequal period coordinates. The corrected synthetic case retained revision 1 until the planner reviewed the mismatch, then saved revision 2 with the previous instruction kept separately. All 422 related service and model tests and seven browser tests passed on the local change. No production claim, school writes, schema change or migration. A rollback to PR 475 removes the inherited instruction check. Inspect changed duties in Plan management before saving.
