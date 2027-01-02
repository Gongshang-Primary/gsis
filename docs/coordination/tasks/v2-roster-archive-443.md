# Restore access to earlier Google history from Roster V2

Model: Codex. Claimed 2 January 2027 at 14:15 Singapore on codex/v2-roster-archive-443.

After PR 443. SRC 275, 281 and 282. Restore the official read only archive link for personal duties, personal calculations and statistics. Keep the source boundary visible and the current authority unchanged. No requests for historical school data.

## Review
Classic links to /archive.html in roster-operations-ui.js, roster-calculations.js and roster-statistics-ui.js. The public school page responded with HTTP 200 and showed all three view choices. It opens on My relief history. Use the fixed URL in a separate tab without forwarding a referrer, record ID, date or account. Leave sign in and coverage to the official service.

All three new route checks failed before the change. Twenty one browser cases passed with synthetic records. Dot 436B will verify the authenticated source separately. No archive import, changing of authority or school data. To roll back, remove the three links and their shared presentation helper together.
