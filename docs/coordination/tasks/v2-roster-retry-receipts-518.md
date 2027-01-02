# Follow the live retry result in Daily Notify and preserve uncertain holds

Model: Codex. Claimed 3 January 2027 at 01:42 Singapore on codex/v2-roster-retry-receipts-518.

After PR 518. Reproduce overnight synthetic delivery tests. Preserve original and retry attempts and prevent unintended duplicate submission. No real sends or configuration changes.

Keep the link between an original notice and its one Admin retry, show the recorded destination and hold sending or uncertain receipts across a timetable change. Preserve the original rejection for audit. Do not infer links for old unlinked attempts.

Five initial failures reproduced. Local results include 570 passing service checks including recovery and the 23 independent simulated delivery cases, plus four Chromium checks. No real sends, production writes, deployment or cutover. Hosted checks pending. Based on PR 518. The Venues inventory transition remains incomplete.
