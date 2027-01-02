# Venues template readiness

Model: Codex. Claimed 2 January 2027 at 11:50 Singapore on codex/v2-venues-ready-423 after PR 423. SRC 285 and 286. See [room policies](v2-venue-owners-419.md).

The owner requested live Venues messaging and selected Gongshang Primary. Dot 420A confirmed the two relevant switches are on and no waiting jobs were visible. The saved catalogue still has two pending Venues templates while Meta has approved both. The selected messaging account matches the configured V2 provider. Dot did not refresh the catalogue.

Scope a recheck to existing pending approval requests and timetable cancellations on the authorised V2 account. Require enabled dispatch, the enabled Venues category, the checked school sender, an idle queue, a complete Meta listing and exact field and URL contracts. Do not enable unrelated templates, change switches, enqueue messages or retry prior jobs. Respect newer settings and catalogue refreshes. Use synthetic provider and queue tests first. Separate provider approval, live readiness and delivery. Keep roster authority, roles, bookings and timetable records unchanged. Rollback uses the previous verified V2 version. A successful provider refresh is independent of code rollback.

At 11:56 Singapore the initial local service group passed 126 cases, including 29 focused checks. Two mobile checks distinguished pending entries, verified approvals and unchanged results. Specifications independently reviewed the change. Added the restart rehearsal to the tracked suite. All 30 focused checks then passed. Earlier blocked and rejected jobs survived unchanged. The manual distinguishes the broader effect of a full Refresh from Meta.

The V2 alarm checks the saved pending catalogue only once per revision. The singleton wa_venue_review records its revision and attempt time. Any provider, sender, pending job, settings, version or unrelated template discrepancy leaves the saved catalogue intact. Normal roster and evening work runs before this check. No new endpoint, provider credential, dispatch category or booking migration. Check the live panel after release. The two other notices require their own approved contracts. For operational rollback disable Venue bookings. Reverting code alone does not undo a successful catalogue refresh.

Independent UAT passed 32 synthetic checks. With the two checked templates approved, both subsequent eligible notices reached their intended fake recipients with the expected fields and booking links. Neither repeated. Preferences and two blocked jobs remained unchanged. No real message was sent.

12:01 Singapore. Run 53245022460 passed 2,038 service cases but stopped 130 recovery checks at the inventory boundary because wa_venue_review was unclassified. Candidate 192 received no traffic. Treat the optional single row like the saved sender and catalogue. Count and verify it only in the original. Test a new backup with a review row and a historical backup without this table. No messaging data enters an active rehearsal other than the existing acknowledgement ledger. Keep the unknown table guard in place.

12:02 Singapore. All 131 recovery checks and all 30 approval review checks passed together. This includes the older backup, the counted review row, job isolation, disabled rehearsal dispatch and unchanged source file.
