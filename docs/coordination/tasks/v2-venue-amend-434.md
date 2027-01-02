# Retain owner approval when a booking has no changes

Model: Codex. Claimed 2 January 2027 at 13:19 Singapore on codex/v2-venue-amend-434.

After PR 434. SRC 283 to 286. Stop an unchanged amendment from reopening an approved request or generating a fresh notice. Test room switching and a real edit in each policy, including an approved repeat. Synthetic data and simulated notifications only.

2 January 2027 at 13:23 Singapore. An unchanged amendment could send an approved repeat or a single approved booking back to Pending. The action is now disabled when the room, date, time, purpose, size and booker still match. The service also rejects an older client attempting to reopen the request without a change. Actual amendments continue to use the destination policy. No owner confirms every available date. Confirm and notify still needs approval from the second occurrence. Existing pending requests in the same room still need a decision.

146 service cases, five manual checks and seven Chromium cases passed locally. Independent replay passed two browser and twelve service checks including a simulated notice comparison. An unchanged booking generated no notice. An actual change required approval. Moving to a no owner room confirmed immediately. No school records or real recipients were used.
