# Roster recovery and migration decision

**Break timing compatibility**  A revision can now retain a 30 minute recess placed in one period with two 15 minute periods as its reset position, or the reverse. PR 432 records the exact school bells for these moves. Keep a verified build containing that reader for restoration and rollback. Earlier builds reject those revisions even if the current plan has since been reset. Check both offline exports and the historical revisions in a closed rehearsal. Never replace school records to accommodate an older reader.

The optional WhatsApp Venues review record stays with the sealed original and its messaging settings. Count and verify it in the inventory when present. Never copy a pending check or its claim into the Roster rehearsal. Earlier backups do not require this record.

**Current scope**  This is a local rehearsal for the V2 school SQLite Durable Object. The legacy Google service remains the production writer until a separate, witnessed handover. A code deployment, green test or successful rehearsal grants no change of authority.

Use [Roster workflows](ROSTER-UI.md), [the earlier comparison](ROSTER-PARITY.md) and [the operations audit](ROSTER_AUDIT.md) alongside this procedure.

## Rehearse a V2 backup

1. Assign a source custodian and an independent verifier. Identify the school object, build, revision, capture time in Singapore, retention policy and recovery point. Record the prefreeze totals from System Health and a private source ledger. Record who may stop or reverse the handover.
2. Obtain a consistent, closed SQLite snapshot through a reviewed school backup procedure. Preserve the entire original backup in restricted storage. This utility has no Cloudflare connection, backup download or importer. A D1 dump, Google workbook, JSON plan or copy of a busy SQLite file cannot serve as this snapshot. If a verified extraction path is unavailable, keep the handover on hold.
3. Work in an isolated environment with Node 24.2 or newer in the 24 series, no production credentials, no network and enough RAM for the school data. Keep the approved source and the backup on read only storage. Keep evidence outside Git. Use an empty restricted evidence directory. Never remove SQLite sidecars to satisfy a check. Obtain a standalone rollback journal snapshot from the backup operator.
4. From the V2 folder, the custodian runs the first command on the original consistent image. Retain the manifest separately under access control. Bind it to the source record and the capture time. The verifier receives a byte copy through the backup process and retrieves the original manifest separately. The verifier runs the second command. These are example paths.

```sh
umask 077
node scripts/roster-recovery.mjs inspect /source/school.sqlite > /evidence/manifest.json
node scripts/roster-recovery.mjs rehearse /backup/school.sqlite /evidence/manifest.json > /evidence/rehearsal.json
```

5. Require exit code zero and a complete report. Record the SHA256, revision, record counts, elapsed recovery time, exceptions and verifier. Compare with the independent source ledger. A manifest regenerated from the candidate copy cannot establish provenance. A matching digest cannot prove that the source included every legacy record.
6. On an error, keep both files and the original manifest. Check the named stage against the source ledger. Reacquire the snapshot or investigate the missing records on an isolated copy. Never fill gaps by copying today's timetable, replaying requests or inventing a provider receipt.

## What the rehearsal covers

| Check | Evidence |
| --- | --- |
| Snapshot | Whole file digest before and after, SQLite integrity check, row counts and digests, exact comparison with the retained inventory. Unknown Roster, STAPLER or WhatsApp tables stop the run. |
| Restore | Only allowlisted data goes into a new SQLite database in memory. The tool preserves row order and row IDs. It executes no source DDL, triggers, Worker startup, alarm or provider command. |
| Reports and decisions | Current reader, contiguous chunks, report IDs, periods, receipts paired with revision history, agreed period replacements linked to the original acceptance and both R charges, saved runs, duty lists, daily assignment rules, manual decisions, peer data, edits and logs. Later cancellation may legitimately change a receipted report. |
| Publications | Immutable rows, visible and hidden dates, ordinary staff projection, predecessor links, duty origins, acknowledgements, instructions, saved public timetables and original daily reports. Investigate every publication without a timetable. Older versions can lack this evidence. |
| Plans | Saved pattern parts, STAPLER versions, initial grids, earlier alias maps, teacher references, confirmed applications and the actual lessons for each applied day. A separate saved plan can remain unapplied. |
| Rollback compatibility | The real inline conversion runs in a savepoint. The tool compares ordered data, saves and reads with the current code, rolls back the savepoint and verifies the restored records again. The outer transaction is discarded. A previous Worker still needs its own compatibility test. |

Deploy publications, Contacts profiles, private links, locks and WhatsApp state stay in the original image. The inventory checks their counts and hashes. The rehearsal copies only the Roster acknowledgement ledger from WhatsApp. Job counts include the shared queue. They show the backup state and say nothing about delivery. The rehearsal cannot replay jobs. It does not prove current membership, contact validity, callback ownership, live service performance, Drive access, alarm configuration or provider delivery. The tool validates the complete revision history and two Admin records. Older archives missing this evidence require review.

## Before moving the Google service

Each step requires recorded evidence. Any unresolved discrepancy keeps the existing writer and route in place.

1. **Inventory the real source.** Identify the active Apps Script deployment, Sheets, Drive folders, offline plans, worker receipts and pending actions. Record active routes, service identities, triggers, callback, private link policy and time zone. Preserve native backups, change history and the old build. Historical D1 data alone cannot establish which actions took effect.
2. **Freeze in a planned window.** Confirm authority for this Roster window. Pause edits and background writers at the source, drain accepted requests and capture the final change boundary. Account for late submissions. Keep a private record of callbacks arriving during the pause. Disable outbound access on the rehearsal target. Switching off automatic dispatch alone can still allow a manual send.
3. **Map identities before importing.** Match school accounts and stable staff IDs against the published Deploy plan and Contacts. Verify the dated SMC schedule separately from Power User grants. Resolve ambiguous names and inactive accounts with an Admin. Preserve unmatched reports. Only matching baseline teachers or staff on the applied independent plan can generate relief demand.
4. **Stage the exact records.** Use a reviewed importer in an isolated target. Retain source keys and revisions. Repeating the import must produce zero extra records. Resolve the legacy timetable effective range, priority and odd or even week for each date. Preserve recess settings and the complete confirmed STAPLER grid including suspended lessons. Record blank days explicitly. Never rerun the allocator to recreate historic choices.
5. **Reconcile by date and identity.** Compare staff, periods, absence ranges, reasons, cancellations, original request IDs, instructions, protected and manual assignments, peer arrangements, combined or skipped cover, balances and audit logs. Check draft, hidden and released rows separately. Compare the original daily report, every visible correction, acknowledgements, saved plan versions and per day exports. Keep old evidence readable when an exact conversion is unavailable. Require an explicit decision on any exception.
6. **Keep messages on hold.** Match jobs, retries and acknowledgements to provider receipts and the previous sender. Preserve completed, uncertain and interrupted outcomes. Check provider evidence before any retry. Never resend because the database was restored. Verify the callback and scheduler each have one owner. Expire prior editing leases and review private links before reopening access.
7. **Decide and test.** Require a verified staged backup, successful independent rehearsal, zero unexplained discrepancies and a tested return path. Verify staff, duty officer, power and Admin access, simultaneous morning submissions, lost responses and fresh reads. Record a named decision before moving the writer, then the route. Observe the next morning run and reconcile every action accepted during the switch.
8. **Reverse safely if needed.** Stop new mutations and dispatch. Capture the final delta, reconcile it against the last accepted source requests and preserve all job and audit evidence. Restore one writer and one callback. For an older reader that requires inline reports, perform the conversion only within an approved storage transaction after backup. Recheck every ordered ID and count before switching readers. A shared school object rollback also affects other modules and needs their own recovery checks.

## Repeat local tests

```sh
TZ=Asia/Singapore node --test tests/roster-recovery.test.mjs tests/roster-report-store.test.mjs
```

The fixtures use synthetic school days, accounts and provider records. A test run supplies no live migration evidence.

## Compatibility after the January workflow review

Keep the current reader and writer together. A synthetic downgrade to PR 393 failed to open operational lessons with more than 120 characters in a subject, teaching group or venue. It also refused to cancel a long report, discarded deliberate omission on edit and attempted a previously held reminder. Even a read only downgrade can affect an existing timetable.

Use a compatible correction. Preserve indexed calendars, receipts, lesson accounts, issued hours and holds. Verify the original record with a copy before restoring. Test started duties at the original and revised clocks. Preserve the current publication, pending alerts, retry state and evidence of manual review. An automatic dispatch switch that drops queued work cannot serve as a temporary pause. Check the actual recipients and provider results before resuming dispatch. Do not replay commands from an earlier build.

### Report period evidence and proposals · 2 January 2027 SGT

Keep periodTimes with the selected period numbers, original report, receipt, instructions and proposal links. A proposal does not show peer acceptance. Compare the saved account and lesson evidence before offering a replacement. Reconcile interrupted requests against the existing receipt before another write.

Rehearse inline and indexed calendars separately. A full Suite save can legitimately change the entry between report receipts. Check those revisions against history. Reject missing or changed hours for a demonstrably continuous selection. Older generic saves may not prove how long a period was selected. Leave unknown times blank and keep the original receipts.

Prefer a compatible correction. A prior writer may accept a row yet remove its recorded hours on edit. Stop report edits during a downgrade and verify the last known receipt before resuming. Never infer historical times from the current bells. Keep the longer field readers and held reminders from the preceding release.

### Dated eligibility and preserved form levels

Preserve original assignment rows, school publications, attendance evidence and plan history. A change of staff category affects new relief. It must not rewrite earlier teaching records. Inspect changed assignments on the original date. Review a conflicting future peer agreement before releasing it. Treat a saved score as evidence of ranking at the time of that decision.

Use a reader and writer that retain the plan’s recorded form names, levels and explicit empty lists. A previous writer can discard those details or drop periods when removing a custom class. If a block was already shortened, compare earlier History entries, teacher membership and all periods. Restore only a reviewed draft. Confirm and Apply are separate decisions. A rejected Apply from an old tab preserves the confirmation. Download local edits, reload Roster and check the current bells and duties before retrying.

For a booking series, compare every listed date and time with the saved result. Reopening the old dialog can include an earlier booking on the same date. Leave previous cancellation receipts intact. Never use a database rollback to correct a single booking.
### Sponsored planning records

Keep the grant, activation authority and sponsored action tables with the request, decision and plan histories. The rehearsal verifies a grant against the start of its own plan, and each material action against the matching actor, timestamp and confirmed or applied revision. A later revocation preserves the original approval and action evidence. An approval missing explicit activation scope cannot authorise Apply. Editing locks remain excluded from restoration. A previous reader may grant broader access. Freeze writes and verify all active grants before rollback.
### WhatsApp retry evidence

Preserve wa_retry_attempts with wa_jobs. It links an original notice to its one Admin retry. Older snapshots may have no links. Never infer a match from a phone suffix or a nearby timestamp. Check provider evidence for any unresolved historical retry before resending. Keep dispatch disabled during rehearsal.
