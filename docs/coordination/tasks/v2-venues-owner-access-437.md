# Explain room closures when changing an owner role

Model: Codex. Claimed 2 January 2027 at 13:34 Singapore on codex/v2-venues-owner-access-437.

After PR 437. SRC 283 to 286. Review the Venues Users warning and confirm that temporary room availability shown to an administrator is not saved by another action. Test both policies on synthetic rooms. No live role or room changes.

The Users dialogs described only a special room. Removing or changing the last assigned Power User closes any assigned room. Assign another owner first to keep it open. Deliberately selecting No owner in Room settings remains a separate decision.

An old room can have an owner whose role is unavailable. The room stays closed in the booking view. Saving a different room must preserve the original setting. If another administrator restores the historical role first, the room list revision and history now advance in the same transaction. A stale save must refresh. A real role removal still clears assignments, so granting the role later cannot reinstate them.

Both failures reproduced before correction under both policies. The original Users warning failed a separate browser check. All 153 Venues checks, eight independent synthetic checks and six local browser flows passed after correction. No data migration or delivery. For rollback, restore the preceding V2 application and review room changes after any membership edits. Do not restore a school database or reopen a room automatically.
