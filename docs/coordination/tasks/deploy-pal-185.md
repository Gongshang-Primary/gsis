# Deploy PAL access • SRC 185

Model: Codex. Independent agent review and tests. 31 December 2026 Singapore. Branch codex/deploy-pal-access-185 from edaa8d59134590f6711a6e32c148091153df0650. Follow the pull request for the current revision and Actions evidence.

## Scope

One Admin managed list per plan controls the PAL switch and manual teacher changes in IP. Any existing User or Power User can be selected. The narrow editor for Users cannot publish or write other subjects. Existing Admin rights remain. Keep group structure, account management and recovery outside delegated access. Do not copy the list when duplicating, restoring or publishing a plan.

## Initial list

The remote school directory showed three active YH appointments, excluding AYH. Two linked GSPS addresses matched current Power Users. One school address was blank. The owner confirmed that the third person should remain pending. The published plan was 2027 T1, revision 101, with automatic FTs enabled. No individual names or addresses belong in the repository.

On the first eligible production workspace start, check the current 2027 T1 publication and corresponding working plan. Require three unique active appointments with stable identities. Add only verified existing accounts. Preserve a pending entry for the missing link. Do not change membership, lesson assignments, the switch or the published revision. After Contacts is corrected an Admin must grant the pending person access. Later restarts must respect revocation.

## Verification and review

Run `TZ=Asia/Singapore node --test server/ip.test.mjs server/pal-access.test.mjs` in v2. Check the scope and revision of each grant, contact link changes, removal and rejoining, plan copies, stale saves, undo, Excel and normal User restrictions. In Chromium, verify the searchable list and the User editor. Test manual only, an empty cell, a separate automatic cell, an FT change and reset to automatic. Check that displayed assignments and loads follow the effective selection. A review identified overlapping PAL and FT codes. Reject ambiguous codes and exclude those cells from delegation. Use the pull request for actual results.

## Release and recovery

Development only. Neither the live Worker nor the school directory was changed during implementation. Before release retain a verified backup of plans, publications, role history, access records and recovery points. Verify the resulting editor count and pending reason in Settings before accepting changes. For rollback, revoke access or stop writes, retain the PAL history, pending and seed tables, and reconcile all saved manual overrides before using an older reader. An older reader could silently reapply automatic FTs. Restore a compatible version with its verified data if necessary.
