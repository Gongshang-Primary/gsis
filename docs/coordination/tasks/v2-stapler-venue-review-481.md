# Check venue impact before applying STAPLER

Model: Codex. Claimed 2 January 2027 at 20:40 Singapore on codex/v2-stapler-venue-review-481.

After PR 481. Give the administrator or duty officer a read only impact review on a saved draft. Recheck the actual confirmed version and current bookings before any change. Use isolated synthetic fixtures. No school booking changes, cancellations or notices.

## Scope

After #481. A saved draft reports how many confirmed bookings would be cancelled on Apply. Only an administrator or the officer on duty gets the count. No booking data, contact information or identities cross into Roster. Reuse the actual linked room and turnaround calculation. Confirm leaves bookings unchanged. A positive count requires explicit acknowledgement in the dialog. Recheck the count, date, version, venue revision and published edition inside the transaction. Roll back stale Apply requests.

## Evidence

All 450 focused checks passed, including six missing or stale review attempts and a simulated write failure. Three Chromium flows passed. The phone test verifies review before editing with no lease, an unchecked submit, and one deliberate synthetic cancellation. The first run exposed the mobile Plan tools menu in the fixture and a missing review in an older rollback fixture. Both are corrected. No live Apply, changes to bookings or actual messages.

## Handoff

Review the exact head. Revert together with the Apply controls and keep versions and booking history intact. After release, check Monday read only before any operational decision. A positive count needs authorised resolution and a new review. Keep Classic official.
