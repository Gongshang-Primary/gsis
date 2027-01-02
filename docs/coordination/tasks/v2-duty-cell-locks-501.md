# Coordinate live duty cell edits across officers

Model: Codex. Claimed 2 January 2027 at 23:58 Singapore on codex/v2-duty-cell-locks-501.

After PR 501. SRC 326 to 336. Restrict temporary editing locks and material change events to authenticated duty officers for the selected date. Keep unrelated edits independent. Verify current access and real lesson identity on the server. No live school writes.

SRC 326 to 337. Per date WebSocket subscriptions show a lesson and editor username only to the current duty team and administrators. A normal commit checks the active editing operation inside the transaction, after identifying retries. Releasing the lock never applies a tentative choice. Older whole draft clients cannot change a locked cell. The client channel merges consecutive confirmed receipts and requests a fresh authenticated view for gaps. No direct live activity, deployment or authority change.

An independent sealed backup rehearsal failed after the first manual receipt because the inventory lacked the new table. Restores now retain these records and verify the actor, revision, command, operation ID, decision and log association. The 139 recovery cases passed including negative controls. All 78 targeted checks passed. Dry build and the local Cloudflare Worker test passed using actual WebSockets, two synthetic roles, a competing request, two disjoint edits, exactly two audit entries, a lost response and disconnect. Reproduce after npm run build with TZ=Asia/Singapore node tests/roster-cells-worker.mjs. Hosted and authenticated UAT remain separate.

The interactive planner still needs to subscribe, display locks, rank manual choices and preview warnings. Hold the intermediate release. Existing issued duties and official Classic authority stay unchanged. Preserve the receipt inventory on rollback and never run an unaware allocator over manual blanks.
