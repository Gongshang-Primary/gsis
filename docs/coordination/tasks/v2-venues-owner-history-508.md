# Protect past preparation notes and audit per room policy changes

Model: Codex. Claimed 3 January 2027 at 00:51 Singapore on codex/v2-venues-owner-history-508.

After PR 508. Synthetic Venues role and booking regression work for recent owner instructions. Protect ended confirmed bookings at read and save, keep pending decisions available, record stable room policy changes, verify new room modes and reload. No real bookings, transfers or messages.

A room owner no longer receives another teacher's preparation notes for ended confirmed bookings. The booker and administrators retain the record. Pending decisions remain available and an ended request can only be declined. Changes to room policy and ownership identify the stable room, unit and policy transition in the audit. Existing bookings and unrelated rooms are unchanged.

152 service tests and 11 Chromium scenarios passed locally. Three new scenarios use two newly published rooms with the same display name, real in memory Suite transactions and fresh reads after reload. Free and approval were exercised at 390 pixels, notify at 1366 pixels. The service checks cover transfer, exact end in Singapore and retained preparation. The prior generic audit expectation was updated to check exact room creation actions. Indexing the projected bookings once reduced seven sample median validation at 5,000 synthetic bookings from 307.1 to 60.4 ms with identical restored rows.

Draft for Claude review on #508. No production edits, bookings or sends. These changes do not open any rooms or change live policy. Before rollback retain audit entries and recheck ended booking privacy.
