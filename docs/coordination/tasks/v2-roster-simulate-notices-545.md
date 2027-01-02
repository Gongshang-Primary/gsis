# Rehearse release, receipts and acknowledgments in the isolated Roster simulator

Model: Codex. Claimed 3 January 2027 at 05:02 Singapore on codex/v2-roster-simulate-notices-545.

After PR 545. Authorised simulator source only. Reuse duty comparison and notice policy with local teacher keys, roles, clock and message states. No actual publication, endpoints, links, provider calls or school writes.

3 Jan 2027 SGT. Dot 496 through 498, 531 through 534 and 665. Release and messages now rehearses duty publication, recipient review, missed notices, virtual receipts, expiry, one eligible Admin retry and personal acknowledgment. The existing school date and separate simulated date stay distinct. The simulation uses the Roster job planner with isolated linked identities and no mobile numbers, transport, shared session, queue or application writes. Reuse the personal timetable renderer and the original applied snapshot only when its account and clock match. Undo rebuilds the earlier view.

906 targeted local tests including 30 independent checks. Corrected stale cancellation previews, pending cancellations, suppression after acknowledgment and a difference between the start lock and the published clock. Final focused suite passed 19 service cases and 12 independent probes including SQLite query only. The complete rehearsal passed Chromium at 1366 and 360 with 27 isolated reads each. The personal timetable and duties suites passed 29 browser cases. Two local Worker checks passed. No real recipients, school changes or notification settings. CI, verified deployment and Dot UAT separate. Scheduled notices, combined morning timetable updates and daily file evidence remain separate work. Revert this commit to remove the new rehearsal without a data conversion.
