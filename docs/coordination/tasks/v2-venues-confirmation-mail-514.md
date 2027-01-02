# Email receipts for explicit Venues bookings

Model: Codex. Claimed 3 January 2027 at 01:24 Singapore on codex/v2-venues-confirmation-mail-514.

After PR 514. Verify independent mail confirmation and cancellation receipts against Contacts with synthetic recipients. No live queue or configuration changes.

### STAPLER regression in the parent stack

A separate corrective commit on this branch addresses all 12 hosted failures in PR 510 run 53328701496. A placement warning read the plan after an interrupted save or lease renewal had cleared it. Bind the warning to its rendered timetable and stop when there is no active plan. All 12 failures and nine additional absence cases passed in local Chromium with the existing 30 second test and five second assertion limits. No change to the lock, placement checks or test limits.

Explicit Venues bookings use the same event for separate email and WhatsApp jobs. Check a unique school Contacts identity at queue and claim, preserve the assigned owner and approval rules, and report relay health without exposing recipient details. Support confirmed changes, pending withdrawals, manual and timetable cancellations. Ordinary lesson occupancy sends no confirmation. Install the reviewed dedicated relay before enabling VENUE_MAIL_RECEIPTS. No configuration changes, real sends, bookings, deployment or cutover.

18 failures reproduced before implementation. Passed 317 local Venues and messaging cases, 54 focused email checks including four additional two channel cases, and 52 independent synthetic provider scenarios. These groups overlap. Separate commit 52422309 fixes the placement warning after interrupted saves and expired locks in the parent stack. All 12 failing hosted scenarios from PRs 510 and 511 passed locally alongside nine absence checks. Await full hosted CI.
