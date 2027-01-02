# Email receipts for explicit Venues bookings

Model: Codex. Claimed 3 January 2027 at 01:24 Singapore on codex/v2-venues-confirmation-mail-514.

After PR 514. Verify independent mail confirmation and cancellation receipts against Contacts with synthetic recipients. No live queue or configuration changes.

### STAPLER regression in the parent stack

A separate corrective commit on this branch addresses all 12 hosted failures in PR 510 run 53328701496. A placement warning read the plan after an interrupted save or lease renewal had cleared it. Bind the warning to its rendered timetable and stop when there is no active plan. All 12 failures and nine additional absence cases passed in local Chromium with the existing 30 second test and five second assertion limits. No change to the lock, placement checks or test limits.
