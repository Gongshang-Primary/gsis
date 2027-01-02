# Write and find private planning instructions by date and duty

Model: Codex. Claimed 2 January 2027 at 19:21 Singapore on codex/v2-stapler-write-instructions-470.

After PR 470. SRC 291 and 294. Add local draft authoring and lookup for planners, including dates without imported instructions. Preserve the source reference and existing duty scope. Do not send, apply or publish notes. No school data or Classic change.

## Outcome and verification

Plan management uses the existing date, edit lock, local undo, preview, save, recovery and revision checks. New duty instructions cover one period for the whole team. Editing an existing duty keeps all its periods and teachers and its reference. Changed duties require review. See the [workflow](../../../v2/ROSTER-WORKFLOWS.md#write-planning-instructions).

422 local focused checks and five Chromium cases passed. A synthetic 627 teacher period run measured 12 worksheet reviews. Median click through layout was 153 ms on PR 469 and 138 ms here. Timing varies. The original grid no longer builds a 624 element note panel only to decide whether to display a button. Building the panel on demand takes about 8 ms in this example. No access, storage, production or messaging change. Revert V2 code only if necessary. Preserve drafts.
