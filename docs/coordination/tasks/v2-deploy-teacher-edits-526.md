# Preserve concurrent teacher edits before Contacts review

Model: Codex. Claimed 3 January 2027 at 02:34 Singapore on codex/v2-deploy-teacher-edits-526.

After PR 526. Detect changed teacher fields on the server and retain local choices across drafts, restores and independent saves. Prepare the source comparison for Contacts. Synthetic fixtures only. No school changes, sends, rollout or cutover.

A teacher save now compares the original value of each touched field. A refreshed revision cannot silently replace another planner's change. Review Saved and Mine in the Teachers sheet, with real labels for linked appointments and subjects. Different fields merge. The same comparison powers room edits. Old unreviewed teacher changes without revision or original are refused. The landing manual and README include the resolution steps.

Both initial stale name probes failed. All 237 local service checks passed, including the real Worker. Five browser checks covered teacher choices, Contacts review, linking and the manual. Two separate two planner room checks passed, including draft recovery. No school changes, releases or sends.

Hold until hosted checks and source review. The mandatory Contacts gate and publication of shared fields are separate work. Roll back as one build and preserve drafts for review.
