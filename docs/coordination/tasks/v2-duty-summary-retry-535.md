# Respect uncertain duty summary retries across clock slots

Model: Codex. Claimed 3 January 2027 at 03:37 Singapore on codex/v2-duty-summary-retry-535.

After PR 535. Reproduce an uncertain retry then a material peer change. Hold later summary dispatches for the same officer and date until resolved. Keep other recipients independent. Isolated dispatch tests only, no live messages.

After #535. Duty summaries now check the linked manual retry before staging a later notice. A sending or uncertain result holds that officer and school date. Other verified officers can still receive a valid change. Same content stays deduplicated. No new dispatch path, live send or activation.

Both independent reproductions failed before the fix. 190 tests now pass, including a rejected first send, manually retried accepted, rejected and uncertain outcomes, intervening peer changes and a separate officer. Local fake transport only. No release or cutover assumed.
