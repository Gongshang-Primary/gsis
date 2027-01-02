# Review and apply Venues booking impact on Deploy publication

Model: Codex. Claimed 3 January 2027 at 02:22 Singapore on codex/v2-deploy-publication-impact-525.

After PR 525. Guard both Publish and Republish, preserve room history and cancel only newly invalid future bookings with review and separate notification records. Synthetic tests only. No school writes, sends, rollout or cutover.

Both publication actions now review the exact saved target and operational impact before committing. Deploy shows aggregate room and booking changes, requires explicit acknowledgement for cancellations, rejects stale reviews and invalid historical registers, protects linked turnaround time and keeps original room labels. Only future Pending or Confirmed booking occurrences newly invalidated by retirement or timetable conflict are cancelled. The audit, edition, venue projection, queues and receipt share the transaction. Earlier tabs must reload. The manual and SUITE guide describe the flow.

PRs 522 through 525 each failed the same Roster baseline test. Roster now writes only the cancelled rows, preserving unrelated history and saved settings. The stronger existing test checks both. Fifteen of 22 initial publication checks failed. Six real queue trials also found cancellations discarded when the label was pinned. All 335 final local service cases passed including the stronger baseline checks. Ten local Chromium cases passed after narrowing the Cancel selector. All 21 independent edge cases passed. These include late rollback, actual queue logic, simulated delivery, original room identity and a thousand historical rows. No provider sends.

Hold for hosted CI, Contacts review and safe hosted UAT. The Venues email relay must recognise the updated inventory message before activation. Legacy email uses the recorded address. Only receipt mode checks current staff identity. No configuration changes, school writes, live messages, deployment or cutover. Roll back with the prior verified build and reconcile any committed editions, cancellations and notice receipts first.
