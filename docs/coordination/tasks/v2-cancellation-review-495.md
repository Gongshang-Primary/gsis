# Exercise both stages of the cancellation review

Model: Codex. Claimed 2 January 2027 at 22:58 Singapore on codex/v2-cancellation-review-495.

After PR 495. The #491 and #492 hosted browser tests attempted to act on the underlying form during the combined absence review. Check both stale and accepted review paths and assert no writes before confirmation. Synthetic fixtures only.

Hosted runs 53309838162 and 53310855235 completed 2,323 and 2,327 service tests respectively. Both stalled on the cancellation check. Reproduced locally. The test tried Cancel while Review combined absence was active above the original form. Close the stale review first. For a current selection, go back and verify all 17 reports remain until Confirm cancellation, then verify only the unselected record remains.

The original browser case now passes locally with the hosted 30 second limit. No product logic changed. Hosted checks and Claude review pending. No school actions.
