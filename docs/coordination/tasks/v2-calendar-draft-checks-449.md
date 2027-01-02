# Validate school terms and each Calendar occurrence before staging

Model: Codex. Claimed 2 January 2027 at 14:57 Singapore on codex/v2-calendar-draft-checks-449.

After PR 449. SRC 282. Check a missing first day in Year setup and one edited occurrence before applying changes to an entire series. Preserve local work. V2 only. No Calendar sync or school edits.

Model: Codex. Reproduced a broken Weekly view with a missing first day, acceptance of overlapping dates, and a series edit ending before the start on a shortened occurrence. Year setup now checks terms before Apply. A recovered invalid term can be repaired with notes intact. Save is blocked until then. Each occurrence is checked after its own exceptions are applied.

Verification on the PR 449 base before the urgent Contacts release passed 145 local checks and all 27 Chromium cases for Calendar review, moves, series and live updates. Integrate the urgent Contacts subject columns before deployment. No live year edits or sync. The current compatible fallback is V2 version 214 after confirming traffic.
