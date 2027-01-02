# Release pending peer holds at the configured duty cutoff

Model: Codex. Claimed 3 January 2027 at 00:26 Singapore on codex/v2-peer-holds-505.

After PR 505. SRC 345 and 346. Keep provider and demand reserved until the Singapore cutoff. Retain accepted duties and signed R. Permit valid unfilled late requests. Show effective status, clock and deadlines. No publication or live sends.

The server holds both the lesson and colleague until the earlier of the first bell and the configured Singapore cutoff. The default is 06:00. The original cutoff stays with each offer. Reply remains possible until the first lesson while cover is still open. A late acceptance cannot replace an automatic allocation. Whole day edits and cell edits respect the same reservation. Signed R and valid accepted peer cover survive later runs.

Local evidence includes 1,600 passing service checks, two live clock duty grid views, two personal reply views and a System Rules browser check with synthetic records. The scheduled checks ran at 05:45, 06:00, 06:15 and 06:29. A separate whole day edit reproduced a missing validation before the fix. The new regression passed. The explicit Duty SMC override and audit remain separate work.

Stacked after #505. Draft for Claude review. No merge, production switch, school data change, external message or cutover. Hosted checks and Dot verification remain separate.
